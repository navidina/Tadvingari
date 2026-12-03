import {
  and,
  asc,
  desc,
  eq,
  gt,
  isNotNull,
  jobs,
  lt,
  lte,
  or,
  sql,
  tokenLots,
  tokenReservations,
  wallets,
  walletTransactions,
  type DbOrTx,
} from '@tadvingari/db';
import { AppError, type TokenLotSource, type WalletTxType } from '@tadvingari/shared';
import { assertTokenAmount, InsufficientTokensError } from './errors';
import type {
  CreditInput,
  CreditResult,
  DebitInput,
  DebitResult,
  ExpireResult,
  ExpiryInfo,
  LotAllocation,
  ReleaseResult,
  ReserveInput,
  Reservation,
  SettleResult,
  WalletBalance,
  WalletOwner,
} from './types';

/*
 * Ledger-based token wallet.
 *
 * Invariants (all enforced under a `SELECT … FOR UPDATE` lock on the wallet row):
 *   - wallets.balance  = Σ token_lots.remaining of the wallet
 *   - wallets.reserved = Σ token_reservations.amount of its active reservations
 *   - 0 ≤ reserved ≤ balance (also a DB check constraint)
 *   - every change to balance/reserved writes exactly one wallet_transactions row per effect, in the
 *     same transaction, carrying balance_after/reserved_after.
 *
 * Reservations earmark lots at reserve time (soonest expiry first, stored in `allocations`), so a
 * reservation made before a lot expires is still charged from that lot, and the expiry sweep never
 * expires tokens that are held. Lock order everywhere: wallet → reservation → lots.
 */

export type WalletRow = typeof wallets.$inferSelect;
type LotRow = typeof tokenLots.$inferSelect;
type ReservationRow = typeof tokenReservations.$inferSelect;

const DEFAULT_RESERVATION_TTL_SEC = 24 * 3600;

const TX_TYPE_BY_SOURCE: Record<TokenLotSource, WalletTxType> = {
  purchase: 'purchase',
  grant: 'grant',
  subscription_grant: 'subscription_grant',
  referral_bonus: 'referral_bonus',
  adjust: 'adjust',
  refund: 'refund',
  marketplace_sale: 'marketplace_sale',
};

// ---------------------------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------------------------

async function lockWallet(tx: DbOrTx, walletId: string): Promise<WalletRow> {
  const [row] = await tx.select().from(wallets).where(eq(wallets.id, walletId)).for('update');
  if (!row) throw new AppError('NOT_FOUND', { message: `Wallet ${walletId} not found`, messageFa: 'کیف پول پیدا نشد.' });
  return row;
}

interface WalletState {
  id: string;
  balance: number;
  reserved: number;
}

async function setWallet(tx: DbOrTx, state: WalletState): Promise<void> {
  if (state.balance < 0 || state.reserved < 0 || state.reserved > state.balance) {
    throw new AppError('INTERNAL', { message: `Wallet invariant violated (balance=${state.balance}, reserved=${state.reserved})` });
  }
  await tx.update(wallets).set({ balance: state.balance, reserved: state.reserved }).where(eq(wallets.id, state.id));
}

interface LedgerRow {
  type: WalletTxType;
  amount: number;
  reservedDelta?: number;
  lotId?: string | null;
  reservationId?: string | null;
  refType?: string | null;
  refId?: string | null;
  expiresAt?: Date | null;
  descriptionFa?: string | null;
  meta?: Record<string, unknown> | null;
  createdById?: string | null;
  createdAt?: Date;
}

async function writeLedger(tx: DbOrTx, state: WalletState, row: LedgerRow): Promise<string> {
  const [inserted] = await tx
    .insert(walletTransactions)
    .values({
      walletId: state.id,
      type: row.type,
      amount: row.amount,
      reservedDelta: row.reservedDelta ?? 0,
      balanceAfter: state.balance,
      reservedAfter: state.reserved,
      lotId: row.lotId ?? null,
      reservationId: row.reservationId ?? null,
      refType: row.refType ?? null,
      refId: row.refId ?? null,
      expiresAt: row.expiresAt ?? null,
      descriptionFa: row.descriptionFa ?? null,
      meta: row.meta ?? null,
      createdById: row.createdById ?? null,
      // clock_timestamp(): rows written in one transaction keep their insertion order.
      createdAt: row.createdAt ?? sql`clock_timestamp()`,
    })
    .returning({ id: walletTransactions.id });
  return inserted!.id;
}

async function findIdempotent(tx: DbOrTx, walletId: string, key: string) {
  const [row] = await tx
    .select()
    .from(walletTransactions)
    .where(and(eq(walletTransactions.walletId, walletId), sql`${walletTransactions.meta}->>'idempotencyKey' = ${key}`))
    .limit(1);
  return row ?? null;
}

/** Lots with remaining tokens, soonest expiry first (non-expiring last), oldest first. */
async function lotsForConsumption(tx: DbOrTx, walletId: string): Promise<LotRow[]> {
  return tx
    .select()
    .from(tokenLots)
    .where(and(eq(tokenLots.walletId, walletId), gt(tokenLots.remaining, 0)))
    .orderBy(sql`${tokenLots.expiresAt} ASC NULLS LAST`, asc(tokenLots.createdAt), asc(tokenLots.id))
    .for('update');
}

/** Tokens of each lot earmarked by the wallet's active reservations. */
async function lotHolds(tx: DbOrTx, walletId: string): Promise<Map<string, number>> {
  const rows = await tx
    .select({ allocations: tokenReservations.allocations })
    .from(tokenReservations)
    .where(and(eq(tokenReservations.walletId, walletId), eq(tokenReservations.status, 'active')));
  const holds = new Map<string, number>();
  for (const r of rows) {
    for (const a of r.allocations ?? []) holds.set(a.lotId, (holds.get(a.lotId) ?? 0) + a.amount);
  }
  return holds;
}

/** Pick `amount` free (unheld) tokens from lots in consumption order. */
function planAllocation(lots: LotRow[], holds: Map<string, number>, amount: number): LotAllocation[] {
  const out: LotAllocation[] = [];
  let need = amount;
  for (const lot of lots) {
    if (need <= 0) break;
    const free = lot.remaining - (holds.get(lot.id) ?? 0);
    if (free <= 0) continue;
    const take = Math.min(free, need);
    out.push({ lotId: lot.id, amount: take });
    need -= take;
  }
  if (need > 0) throw new AppError('INTERNAL', { message: 'Token lots do not cover the wallet balance' });
  return out;
}

/** Subtract allocations from lots (`lots` must be locked). */
async function consumeLots(tx: DbOrTx, lots: LotRow[], allocations: LotAllocation[]): Promise<void> {
  const byId = new Map(lots.map((l) => [l.id, l]));
  for (const a of allocations) {
    if (a.amount <= 0) continue;
    const lot = byId.get(a.lotId);
    if (!lot || lot.remaining < a.amount) throw new AppError('INTERNAL', { message: `Lot ${a.lotId} cannot cover ${a.amount} tokens` });
    lot.remaining -= a.amount;
    await tx.update(tokenLots).set({ remaining: lot.remaining }).where(eq(tokenLots.id, lot.id));
  }
}

/**
 * Expire the free (unheld) part of every lot of a locked wallet whose `expires_at <= now`.
 * Held tokens stay until their reservation settles (charged from the lot) or is released (expired
 * on the next sweep). Mutates `state`.
 */
async function expireLockedWallet(tx: DbOrTx, state: WalletState, now: Date): Promise<{ lots: number; tokens: number }> {
  const expired = await tx
    .select()
    .from(tokenLots)
    .where(and(eq(tokenLots.walletId, state.id), gt(tokenLots.remaining, 0), isNotNull(tokenLots.expiresAt), lte(tokenLots.expiresAt, now)))
    .orderBy(asc(tokenLots.expiresAt), asc(tokenLots.createdAt), asc(tokenLots.id))
    .for('update');
  if (expired.length === 0) return { lots: 0, tokens: 0 };
  const holds = await lotHolds(tx, state.id);
  let lotsCount = 0;
  let tokens = 0;
  for (const lot of expired) {
    const free = Math.min(lot.remaining - (holds.get(lot.id) ?? 0), state.balance - state.reserved);
    if (free <= 0) continue;
    const remaining = lot.remaining - free;
    await tx
      .update(tokenLots)
      .set({ remaining, ...(remaining === 0 ? { expiredAt: now } : {}) })
      .where(eq(tokenLots.id, lot.id));
    state.balance -= free;
    await setWallet(tx, state);
    await writeLedger(tx, state, {
      type: 'expire',
      amount: -free,
      lotId: lot.id,
      expiresAt: lot.expiresAt,
      refType: lot.refType,
      refId: lot.refId,
      descriptionFa: 'انقضای توکن',
      meta: { source: lot.source },
    });
    lotsCount += 1;
    tokens += free;
  }
  return { lots: lotsCount, tokens };
}

function toReservation(row: ReservationRow): Reservation {
  return {
    id: row.id,
    walletId: row.walletId,
    amount: row.amount,
    status: row.status,
    allocations: row.allocations ?? [],
    expiresAt: row.expiresAt,
  };
}

// ---------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------

/** Fetch the owner's wallet, creating an empty one if missing (race-safe). */
export async function getOrCreateWallet(db: DbOrTx, owner: WalletOwner): Promise<WalletRow> {
  const where = owner.type === 'user' ? eq(wallets.userId, owner.userId) : eq(wallets.teamId, owner.teamId);
  const [existing] = await db.select().from(wallets).where(where).limit(1);
  if (existing) return existing;
  await db
    .insert(wallets)
    .values(owner.type === 'user' ? { ownerType: 'user', userId: owner.userId } : { ownerType: 'team', teamId: owner.teamId })
    .onConflictDoNothing();
  const [row] = await db.select().from(wallets).where(where).limit(1);
  if (!row) throw new AppError('INTERNAL', { message: 'Wallet creation failed' });
  return row;
}

/** Find a wallet by owner without creating it. */
export async function findWallet(db: DbOrTx, owner: WalletOwner): Promise<WalletRow | null> {
  const where = owner.type === 'user' ? eq(wallets.userId, owner.userId) : eq(wallets.teamId, owner.teamId);
  const [row] = await db.select().from(wallets).where(where).limit(1);
  return row ?? null;
}

/**
 * Balance with breakdown by source and the soonest expiry. Lots that are already past their expiry
 * are swept first (unless `sweep: false`), so `available` never includes expired tokens.
 */
export async function getBalance(db: DbOrTx, walletId: string, opts: { now?: Date; sweep?: boolean } = {}): Promise<WalletBalance> {
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    let wallet: WalletRow;
    if (opts.sweep === false) {
      const [row] = await tx.select().from(wallets).where(eq(wallets.id, walletId));
      if (!row) throw new AppError('NOT_FOUND', { messageFa: 'کیف پول پیدا نشد.' });
      wallet = row;
    } else {
      wallet = await lockWallet(tx, walletId);
      const state = { id: wallet.id, balance: wallet.balance, reserved: wallet.reserved };
      await expireLockedWallet(tx, state, now);
      wallet = { ...wallet, balance: state.balance, reserved: state.reserved };
    }
    const lots = await tx
      .select({ source: tokenLots.source, remaining: tokenLots.remaining, expiresAt: tokenLots.expiresAt })
      .from(tokenLots)
      .where(and(eq(tokenLots.walletId, walletId), gt(tokenLots.remaining, 0)));
    const bySource: Partial<Record<TokenLotSource, number>> = {};
    let nextExpiry: ExpiryInfo | null = null;
    for (const lot of lots) {
      bySource[lot.source] = (bySource[lot.source] ?? 0) + lot.remaining;
      if (!lot.expiresAt) continue;
      if (!nextExpiry || lot.expiresAt.getTime() < nextExpiry.expiresAt.getTime()) {
        nextExpiry = { tokens: lot.remaining, expiresAt: lot.expiresAt };
      } else if (lot.expiresAt.getTime() === nextExpiry.expiresAt.getTime()) {
        nextExpiry.tokens += lot.remaining;
      }
    }
    return {
      walletId: wallet.id,
      ownerType: wallet.ownerType,
      balance: wallet.balance,
      reserved: wallet.reserved,
      available: wallet.balance - wallet.reserved,
      bySource,
      nextExpiry,
    };
  });
}

/** Add tokens as a new lot + ledger row (purchase, grant, refund, adjust…). Idempotent with `idempotencyKey`. */
export async function credit(db: DbOrTx, input: CreditInput): Promise<CreditResult> {
  assertTokenAmount(input.amount);
  const now = input.now ?? new Date();
  if (input.expiresAt && input.expiresAt.getTime() <= now.getTime()) {
    throw new AppError('VALIDATION_ERROR', { message: 'expiresAt must be in the future', details: { field: 'expiresAt' } });
  }
  return db.transaction(async (tx) => {
    const wallet = await lockWallet(tx, input.walletId);
    if (input.idempotencyKey) {
      const prior = await findIdempotent(tx, wallet.id, input.idempotencyKey);
      if (prior) return { lotId: prior.lotId ?? '', transactionId: prior.id, balanceAfter: wallet.balance, duplicate: true };
    }
    const [lot] = await tx
      .insert(tokenLots)
      .values({
        walletId: wallet.id,
        source: input.source,
        amount: input.amount,
        remaining: input.amount,
        expiresAt: input.expiresAt ?? null,
        refType: input.refType ?? null,
        refId: input.refId ?? null,
      })
      .returning({ id: tokenLots.id });
    const state = { id: wallet.id, balance: wallet.balance + input.amount, reserved: wallet.reserved };
    await setWallet(tx, state);
    const meta = input.idempotencyKey || input.meta ? { ...input.meta, ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}) } : null;
    const transactionId = await writeLedger(tx, state, {
      type: input.txType ?? TX_TYPE_BY_SOURCE[input.source],
      amount: input.amount,
      lotId: lot!.id,
      refType: input.refType,
      refId: input.refId,
      expiresAt: input.expiresAt ?? null,
      descriptionFa: input.descriptionFa,
      meta,
      createdById: input.createdById,
    });
    return { lotId: lot!.id, transactionId, balanceAfter: state.balance, duplicate: false };
  });
}

/**
 * Spend tokens immediately (no reservation), consuming lots soonest-expiry first. Used for instant
 * purchases such as marketplace templates and admin corrections. Idempotent with `idempotencyKey`.
 */
export async function debit(db: DbOrTx, input: DebitInput): Promise<DebitResult> {
  assertTokenAmount(input.amount);
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const wallet = await lockWallet(tx, input.walletId);
    if (input.idempotencyKey) {
      const prior = await findIdempotent(tx, wallet.id, input.idempotencyKey);
      if (prior) {
        const allocations = (prior.meta?.allocations as LotAllocation[] | undefined) ?? [];
        return { transactionId: prior.id, balanceAfter: wallet.balance, allocations, duplicate: true };
      }
    }
    const state = { id: wallet.id, balance: wallet.balance, reserved: wallet.reserved };
    await expireLockedWallet(tx, state, now);
    const available = state.balance - state.reserved;
    if (available < input.amount) throw new InsufficientTokensError(input.amount, available);
    const lots = await lotsForConsumption(tx, wallet.id);
    const allocations = planAllocation(lots, await lotHolds(tx, wallet.id), input.amount);
    await consumeLots(tx, lots, allocations);
    state.balance -= input.amount;
    await setWallet(tx, state);
    const transactionId = await writeLedger(tx, state, {
      type: input.txType ?? 'settle',
      amount: -input.amount,
      refType: input.refType,
      refId: input.refId,
      descriptionFa: input.descriptionFa,
      meta: { ...input.meta, allocations, ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}) },
      createdById: input.createdById,
    });
    return { transactionId, balanceAfter: state.balance, allocations, duplicate: false };
  });
}

/**
 * Hold tokens for a job. Throws InsufficientTokensError (AppError 'INSUFFICIENT_TOKENS', HTTP 402)
 * when available < amount. With `jobId`, an existing active reservation for the job is returned
 * instead of reserving twice.
 */
export async function reserve(db: DbOrTx, input: ReserveInput): Promise<Reservation> {
  assertTokenAmount(input.amount);
  const now = input.now ?? new Date();
  const ttlSec = input.ttlSec ?? DEFAULT_RESERVATION_TTL_SEC;
  return db.transaction(async (tx) => {
    const wallet = await lockWallet(tx, input.walletId);
    if (input.jobId) {
      const [existing] = await tx
        .select()
        .from(tokenReservations)
        .where(and(eq(tokenReservations.walletId, wallet.id), eq(tokenReservations.jobId, input.jobId), eq(tokenReservations.status, 'active')))
        .limit(1);
      if (existing) return toReservation(existing);
    }
    const state = { id: wallet.id, balance: wallet.balance, reserved: wallet.reserved };
    await expireLockedWallet(tx, state, now);
    const available = state.balance - state.reserved;
    if (available < input.amount) throw new InsufficientTokensError(input.amount, available);
    const lots = await lotsForConsumption(tx, wallet.id);
    const allocations = planAllocation(lots, await lotHolds(tx, wallet.id), input.amount);
    const [row] = await tx
      .insert(tokenReservations)
      .values({
        walletId: wallet.id,
        amount: input.amount,
        op: input.op,
        jobId: input.jobId ?? null,
        userId: input.userId ?? null,
        allocations,
        expiresAt: new Date(now.getTime() + ttlSec * 1000),
        createdAt: now,
      })
      .returning();
    state.reserved += input.amount;
    await setWallet(tx, state);
    await writeLedger(tx, state, {
      type: 'reserve',
      amount: 0,
      reservedDelta: input.amount,
      reservationId: row!.id,
      refType: input.jobId ? 'job' : 'op',
      refId: input.jobId ?? input.op,
      descriptionFa: 'رزرو توکن برای عملیات',
      meta: { op: input.op },
      createdById: input.userId,
    });
    return toReservation(row!);
  });
}

async function lockReservation(tx: DbOrTx, reservationId: string): Promise<{ wallet: WalletRow; reservation: ReservationRow }> {
  const [peek] = await tx.select({ walletId: tokenReservations.walletId }).from(tokenReservations).where(eq(tokenReservations.id, reservationId));
  if (!peek) throw new AppError('NOT_FOUND', { message: `Reservation ${reservationId} not found`, messageFa: 'رزرو توکن پیدا نشد.' });
  const wallet = await lockWallet(tx, peek.walletId);
  const [reservation] = await tx.select().from(tokenReservations).where(eq(tokenReservations.id, reservationId)).for('update');
  return { wallet, reservation: reservation! };
}

/**
 * Charge `actualAmount` (0 ≤ actual ≤ reserved) from the lots earmarked at reserve time (soonest
 * expiry first) and release the remainder. Idempotent: settling a settled reservation returns the
 * original result. Throws CONFLICT for released/expired reservations.
 */
export async function settle(db: DbOrTx, reservationId: string, actualAmount: number, opts: { now?: Date } = {}): Promise<SettleResult> {
  assertTokenAmount(actualAmount, 'actualAmount', true);
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    const { wallet, reservation } = await lockReservation(tx, reservationId);
    if (reservation.status === 'settled') {
      const charged = reservation.settledAmount ?? 0;
      return { reservationId, charged, released: reservation.amount - charged, balanceAfter: wallet.balance, alreadySettled: true };
    }
    if (reservation.status !== 'active') {
      throw new AppError('CONFLICT', {
        message: `Reservation ${reservationId} is ${reservation.status}`,
        messageFa: 'این رزرو توکن قبلاً آزاد شده است.',
        details: { status: reservation.status },
      });
    }
    if (actualAmount > reservation.amount) {
      throw new AppError('VALIDATION_ERROR', {
        message: `actualAmount ${actualAmount} exceeds reserved ${reservation.amount}`,
        details: { actualAmount, reserved: reservation.amount },
      });
    }
    const lots = await lotsForConsumption(tx, wallet.id);
    let consumed: LotAllocation[] = [];
    if (actualAmount > 0) {
      const planned = reservation.allocations ?? [];
      const plannedTotal = planned.reduce((s, a) => s + a.amount, 0);
      if (plannedTotal >= actualAmount) {
        let need = actualAmount;
        for (const a of planned) {
          if (need <= 0) break;
          const take = Math.min(a.amount, need);
          consumed.push({ lotId: a.lotId, amount: take });
          need -= take;
        }
      } else {
        // Reservation without earmarks: take free tokens, excluding other reservations' holds.
        const holds = await lotHolds(tx, wallet.id);
        for (const a of planned) holds.set(a.lotId, (holds.get(a.lotId) ?? 0) - a.amount);
        consumed = planAllocation(lots, holds, actualAmount);
      }
      await consumeLots(tx, lots, consumed);
    }
    const remainder = reservation.amount - actualAmount;
    const state = { id: wallet.id, balance: wallet.balance - actualAmount, reserved: wallet.reserved - reservation.amount };
    await tx
      .update(tokenReservations)
      .set({ status: 'settled', settledAmount: actualAmount, allocations: consumed, settledAt: now })
      .where(eq(tokenReservations.id, reservationId));
    await setWallet(tx, state);
    const jobRef = reservation.jobId ? { refType: 'job', refId: reservation.jobId } : { refType: 'op', refId: reservation.op };
    if (actualAmount > 0) {
      await writeLedger(tx, { ...state, reserved: state.reserved + remainder }, {
        type: 'settle',
        amount: -actualAmount,
        reservedDelta: -actualAmount,
        reservationId,
        ...jobRef,
        descriptionFa: 'کسر توکن بابت عملیات',
        meta: { op: reservation.op, allocations: consumed },
        createdById: reservation.userId,
      });
    }
    if (remainder > 0) {
      await writeLedger(tx, state, {
        type: 'release',
        amount: 0,
        reservedDelta: -remainder,
        reservationId,
        ...jobRef,
        descriptionFa: 'آزادسازی باقی‌ماندهٔ رزرو',
        meta: { op: reservation.op, reason: 'settle_remainder' },
        createdById: reservation.userId,
      });
    }
    return { reservationId, charged: actualAmount, released: remainder, balanceAfter: state.balance, alreadySettled: false };
  });
}

/** Release a reservation without charging (job failed / canceled). Idempotent (returns released: 0). */
export async function release(
  db: DbOrTx,
  reservationId: string,
  reason?: string,
  opts: { now?: Date; status?: 'released' | 'expired' } = {},
): Promise<ReleaseResult> {
  const now = opts.now ?? new Date();
  return db.transaction(async (tx) => {
    const { wallet, reservation } = await lockReservation(tx, reservationId);
    if (reservation.status !== 'active') return { reservationId, released: 0 };
    const state = { id: wallet.id, balance: wallet.balance, reserved: wallet.reserved - reservation.amount };
    await tx
      .update(tokenReservations)
      .set({ status: opts.status ?? 'released', releasedAt: now })
      .where(eq(tokenReservations.id, reservationId));
    await setWallet(tx, state);
    await writeLedger(tx, state, {
      type: 'release',
      amount: 0,
      reservedDelta: -reservation.amount,
      reservationId,
      refType: reservation.jobId ? 'job' : 'op',
      refId: reservation.jobId ?? reservation.op,
      descriptionFa: opts.status === 'expired' ? 'آزادسازی رزرو منقضی‌شده' : 'بازگشت توکن رزروشده',
      meta: { op: reservation.op, ...(reason ? { reason } : {}) },
      createdById: reservation.userId,
    });
    return { reservationId, released: reservation.amount };
  });
}

/**
 * Zero out expired lots (monthly grants at Jalali month end, old packages) with `expire` ledger
 * rows, wallet by wallet. Tokens held by active reservations are left until settle/release.
 */
export async function expireGrants(db: DbOrTx, now: Date = new Date()): Promise<ExpireResult> {
  const candidates = await db
    .selectDistinct({ walletId: tokenLots.walletId })
    .from(tokenLots)
    .where(and(gt(tokenLots.remaining, 0), isNotNull(tokenLots.expiresAt), lte(tokenLots.expiresAt, now)));
  const result: ExpireResult = { walletsTouched: 0, lotsExpired: 0, tokensExpired: 0 };
  for (const { walletId } of candidates) {
    const r = await db.transaction(async (tx) => {
      const wallet = await lockWallet(tx, walletId);
      return expireLockedWallet(tx, { id: wallet.id, balance: wallet.balance, reserved: wallet.reserved }, now);
    });
    if (r.tokens > 0) result.walletsTouched += 1;
    result.lotsExpired += r.lots;
    result.tokensExpired += r.tokens;
  }
  return result;
}

/** Release active reservations whose TTL passed (worker crashed / job lost). Returns the count. */
export async function expireStaleReservations(db: DbOrTx, now: Date = new Date()): Promise<number> {
  const stale = await db
    .select({ id: tokenReservations.id, amount: tokenReservations.amount, jobStatus: jobs.status, tokensCharged: jobs.tokensCharged })
    .from(tokenReservations)
    .leftJoin(jobs, eq(jobs.id, tokenReservations.jobId))
    .where(and(eq(tokenReservations.status, 'active'), isNotNull(tokenReservations.expiresAt), lt(tokenReservations.expiresAt, now)));
  let n = 0;
  for (const r of stale) {
    if (r.jobStatus === 'succeeded') {
      // The job delivered but its settle never landed (crash / DB blip after markSucceeded):
      // charge what the job recorded instead of refunding a finished, paid result.
      const charge = Math.max(0, Math.min(r.tokensCharged ?? 0, r.amount));
      const res = await settle(db, r.id, charge, { now }).catch(() => null);
      if (res && !res.alreadySettled) n += 1;
      continue;
    }
    const res = await release(db, r.id, 'ttl_expired', { now, status: 'expired' });
    if (res.released > 0) n += 1;
  }
  return n;
}

export async function getReservation(db: DbOrTx, reservationId: string): Promise<Reservation | null> {
  const [row] = await db.select().from(tokenReservations).where(eq(tokenReservations.id, reservationId));
  return row ? toReservation(row) : null;
}

export interface TransactionPage {
  items: (typeof walletTransactions.$inferSelect)[];
  nextCursor: string | null;
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  const [iso, id] = raw.split('|');
  const createdAt = new Date(iso ?? '');
  if (!id || Number.isNaN(createdAt.getTime())) throw new AppError('VALIDATION_ERROR', { message: 'Invalid cursor', details: { field: 'cursor' } });
  return { createdAt, id };
}

/** Ledger rows newest first with an opaque keyset cursor. */
export async function listTransactions(
  db: DbOrTx,
  walletId: string,
  opts: { cursor?: string; limit?: number; types?: WalletTxType[] } = {},
): Promise<TransactionPage> {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const conds = [eq(walletTransactions.walletId, walletId)];
  if (opts.cursor) {
    const c = decodeCursor(opts.cursor);
    conds.push(
      or(lt(walletTransactions.createdAt, c.createdAt), and(eq(walletTransactions.createdAt, c.createdAt), lt(walletTransactions.id, c.id)))!,
    );
  }
  if (opts.types?.length) conds.push(sql`${walletTransactions.type} IN (${sql.join(opts.types.map((t) => sql`${t}`), sql`, `)})`);
  const rows = await db
    .select()
    .from(walletTransactions)
    .where(and(...conds))
    .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id))
    .limit(limit + 1);
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null };
}

/** Recompute the ledger invariants of a wallet (for tests, admin audits and reconciliation). */
export async function auditWallet(db: DbOrTx, walletId: string): Promise<{ ok: boolean; balance: number; lotsRemaining: number; reserved: number; activeReserved: number; lastBalanceAfter: number | null }> {
  const [wallet] = await db.select().from(wallets).where(eq(wallets.id, walletId));
  if (!wallet) throw new AppError('NOT_FOUND');
  const [lots] = await db
    .select({ total: sql<number>`coalesce(sum(${tokenLots.remaining}), 0)::int` })
    .from(tokenLots)
    .where(eq(tokenLots.walletId, walletId));
  const [res] = await db
    .select({ total: sql<number>`coalesce(sum(${tokenReservations.amount}), 0)::int` })
    .from(tokenReservations)
    .where(and(eq(tokenReservations.walletId, walletId), eq(tokenReservations.status, 'active')));
  const [last] = await db
    .select({ balanceAfter: walletTransactions.balanceAfter, reservedAfter: walletTransactions.reservedAfter })
    .from(walletTransactions)
    .where(eq(walletTransactions.walletId, walletId))
    .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id))
    .limit(1);
  const lotsRemaining = lots?.total ?? 0;
  const activeReserved = res?.total ?? 0;
  const lastBalanceAfter = last?.balanceAfter ?? null;
  const ok =
    wallet.balance === lotsRemaining &&
    wallet.reserved === activeReserved &&
    (last ? last.balanceAfter === wallet.balance && last.reservedAfter === wallet.reserved : wallet.balance === 0 && wallet.reserved === 0);
  return { ok, balance: wallet.balance, lotsRemaining, reserved: wallet.reserved, activeReserved, lastBalanceAfter };
}
