import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asc, eq, schema, type Database } from '@tadvingari/db';
import type { TestDatabase } from '@tadvingari/db/testing';
import { isAppError } from '@tadvingari/shared';
import {
  auditWallet,
  credit,
  debit,
  expireGrants,
  expireStaleReservations,
  getBalance,
  getOrCreateWallet,
  getReservation,
  InsufficientTokensError,
  listTransactions,
  release,
  reserve,
  settle,
} from '../src/index';
import { createBillingTestDb, createTeam, createUser } from './helpers';

let t: TestDatabase;
let db: Database;

beforeAll(async () => {
  t = await createBillingTestDb('wallet', false);
  db = t.db;
});
afterAll(async () => {
  await t?.drop();
});

async function freshWallet(): Promise<string> {
  const u = await createUser(db);
  return (await getOrCreateWallet(db, { type: 'user', userId: u.id })).id;
}

const DAY = 86_400_000;

describe('getOrCreateWallet', () => {
  it('creates one wallet per owner even under concurrent calls', async () => {
    const u = await createUser(db);
    const wallets = await Promise.all(Array.from({ length: 8 }, () => getOrCreateWallet(db, { type: 'user', userId: u.id })));
    expect(new Set(wallets.map((w) => w.id)).size).toBe(1);
    expect(wallets[0]).toMatchObject({ ownerType: 'user', balance: 0, reserved: 0 });
  });

  it('supports team (shared) wallets', async () => {
    const u = await createUser(db);
    const teamId = await createTeam(db, u.id);
    const w = await getOrCreateWallet(db, { type: 'team', teamId });
    expect(w).toMatchObject({ ownerType: 'team', teamId, userId: null });
    const personal = await getOrCreateWallet(db, { type: 'user', userId: u.id });
    expect(personal.id).not.toBe(w.id);
  });
});

describe('credit', () => {
  it('adds a lot and a ledger row with balance_after', async () => {
    const walletId = await freshWallet();
    const r = await credit(db, { walletId, amount: 50, source: 'purchase', refType: 'payment', refId: 'p1', descriptionFa: 'خرید' });
    expect(r).toMatchObject({ balanceAfter: 50, duplicate: false });
    const [lot] = await db.select().from(schema.tokenLots).where(eq(schema.tokenLots.id, r.lotId));
    expect(lot).toMatchObject({ amount: 50, remaining: 50, source: 'purchase' });
    const [row] = await db.select().from(schema.walletTransactions).where(eq(schema.walletTransactions.id, r.transactionId));
    expect(row).toMatchObject({ type: 'purchase', amount: 50, balanceAfter: 50, reservedAfter: 0, lotId: r.lotId });
    expect((await auditWallet(db, walletId)).ok).toBe(true);
  });

  it('is idempotent per key, also under concurrency', async () => {
    const walletId = await freshWallet();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => credit(db, { walletId, amount: 30, source: 'purchase', idempotencyKey: 'payment:abc' })),
    );
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
    const bal = await getBalance(db, walletId);
    expect(bal.balance).toBe(30);
    expect((await auditWallet(db, walletId)).ok).toBe(true);
  });

  it('rejects non-positive / fractional amounts and past expiry', async () => {
    const walletId = await freshWallet();
    await expect(credit(db, { walletId, amount: 0, source: 'adjust' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(credit(db, { walletId, amount: 1.5, source: 'adjust' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(credit(db, { walletId, amount: 5, source: 'grant', expiresAt: new Date(Date.now() - 1000) })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});

describe('reserve / settle / release', () => {
  it('reserve holds tokens; available = balance − reserved', async () => {
    const walletId = await freshWallet();
    await credit(db, { walletId, amount: 20, source: 'purchase' });
    const r = await reserve(db, { walletId, amount: 8, op: 'transcribe' });
    expect(r.status).toBe('active');
    expect(r.allocations.reduce((s, a) => s + a.amount, 0)).toBe(8);
    const bal = await getBalance(db, walletId);
    expect(bal).toMatchObject({ balance: 20, reserved: 8, available: 12 });
    const ledger = await listTransactions(db, walletId);
    expect(ledger.items[0]).toMatchObject({ type: 'reserve', amount: 0, reservedDelta: 8, balanceAfter: 20, reservedAfter: 8 });
  });

  it('throws InsufficientTokensError (HTTP 402) when available is short', async () => {
    const walletId = await freshWallet();
    await credit(db, { walletId, amount: 5, source: 'purchase' });
    await reserve(db, { walletId, amount: 3, op: 'tts' });
    const err = await reserve(db, { walletId, amount: 3, op: 'tts' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InsufficientTokensError);
    expect(isAppError(err)).toBe(true);
    expect(err).toMatchObject({ code: 'INSUFFICIENT_TOKENS', status: 402, required: 3, available: 2 });
  });

  it('settle charges actual ≤ reserved and releases the remainder (two ledger rows)', async () => {
    const walletId = await freshWallet();
    await credit(db, { walletId, amount: 10, source: 'purchase' });
    const r = await reserve(db, { walletId, amount: 6, op: 'transcribe', jobId: crypto.randomUUID() });
    const s = await settle(db, r.id, 4);
    expect(s).toMatchObject({ charged: 4, released: 2, balanceAfter: 6, alreadySettled: false });
    expect(await getBalance(db, walletId)).toMatchObject({ balance: 6, reserved: 0, available: 6 });
    const ledger = await listTransactions(db, walletId);
    expect(ledger.items.slice(0, 2).map((x) => [x.type, x.amount, x.reservedDelta, x.balanceAfter, x.reservedAfter])).toEqual([
      ['release', 0, -2, 6, 0],
      ['settle', -4, -4, 6, 2],
    ]);
    const res = await getReservation(db, r.id);
    expect(res).toMatchObject({ status: 'settled' });
    expect(res!.allocations.reduce((sum, a) => sum + a.amount, 0)).toBe(4);
    expect((await auditWallet(db, walletId)).ok).toBe(true);
  });

  it('settle is idempotent and refuses amounts above the reservation', async () => {
    const walletId = await freshWallet();
    await credit(db, { walletId, amount: 10, source: 'purchase' });
    const r = await reserve(db, { walletId, amount: 5, op: 'tts' });
    await expect(settle(db, r.id, 6)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const first = await settle(db, r.id, 5);
    const again = await settle(db, r.id, 5);
    expect(first.alreadySettled).toBe(false);
    expect(again).toMatchObject({ charged: 5, alreadySettled: true });
    expect((await getBalance(db, walletId)).balance).toBe(5);
    // A settled reservation cannot be released (no refund after charge).
    expect(await release(db, r.id)).toEqual({ reservationId: r.id, released: 0 });
  });

  it('settle with 0 releases everything', async () => {
    const walletId = await freshWallet();
    await credit(db, { walletId, amount: 4, source: 'purchase' });
    const r = await reserve(db, { walletId, amount: 4, op: 'tts' });
    expect(await settle(db, r.id, 0)).toMatchObject({ charged: 0, released: 4, balanceAfter: 4 });
    expect(await getBalance(db, walletId)).toMatchObject({ balance: 4, reserved: 0 });
  });

  it('release refunds; double release and settle-after-release are safe', async () => {
    const walletId = await freshWallet();
    await credit(db, { walletId, amount: 9, source: 'purchase' });
    const r = await reserve(db, { walletId, amount: 9, op: 'dub' });
    expect(await release(db, r.id, 'job failed')).toEqual({ reservationId: r.id, released: 9 });
    expect(await release(db, r.id)).toEqual({ reservationId: r.id, released: 0 });
    await expect(settle(db, r.id, 9)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await getBalance(db, walletId)).toMatchObject({ balance: 9, reserved: 0, available: 9 });
    const ledger = await listTransactions(db, walletId);
    expect(ledger.items[0]).toMatchObject({ type: 'release', reservedDelta: -9, meta: { op: 'dub', reason: 'job failed' } });
    expect((await auditWallet(db, walletId)).ok).toBe(true);
  });

  it('reserve with the same jobId returns the existing reservation', async () => {
    const walletId = await freshWallet();
    await credit(db, { walletId, amount: 10, source: 'purchase' });
    const jobId = crypto.randomUUID();
    const a = await reserve(db, { walletId, amount: 4, op: 'tts', jobId });
    const b = await reserve(db, { walletId, amount: 4, op: 'tts', jobId });
    expect(b.id).toBe(a.id);
    expect((await getBalance(db, walletId)).reserved).toBe(4);
  });

  it('many parallel reserves never overdraw', async () => {
    const walletId = await freshWallet();
    await credit(db, { walletId, amount: 100, source: 'purchase' });
    const attempts = 40;
    const results = await Promise.allSettled(Array.from({ length: attempts }, () => reserve(db, { walletId, amount: 7, op: 'tts' })));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(14); // floor(100 / 7)
    expect(failed).toHaveLength(attempts - 14);
    for (const f of failed) expect(f.reason).toBeInstanceOf(InsufficientTokensError);
    const bal = await getBalance(db, walletId);
    expect(bal).toMatchObject({ balance: 100, reserved: 98, available: 2 });

    // Settle half and release half concurrently; invariants must still hold.
    const reservations = ok.map((r) => (r as PromiseFulfilledResult<{ id: string }>).value.id);
    await Promise.all(reservations.map((id, i) => (i % 2 === 0 ? settle(db, id, 5) : release(db, id))));
    const after = await getBalance(db, walletId);
    expect(after).toMatchObject({ balance: 100 - 7 * 5, reserved: 0 });
    const audit = await auditWallet(db, walletId);
    expect(audit).toMatchObject({ ok: true, balance: 65, lotsRemaining: 65 });
  });

  it('parallel debits and reserves share the same available pool', async () => {
    const walletId = await freshWallet();
    await credit(db, { walletId, amount: 30, source: 'purchase' });
    const ops = Array.from({ length: 20 }, (_, i) =>
      i % 2 === 0 ? debit(db, { walletId, amount: 3, refType: 'test' }) : reserve(db, { walletId, amount: 3, op: 'tts' }),
    );
    const results = await Promise.allSettled(ops);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    const bal = await getBalance(db, walletId);
    expect(bal.available).toBe(0);
    expect(bal.balance - bal.reserved).toBe(0);
    expect((await auditWallet(db, walletId)).ok).toBe(true);
  });
});

describe('expiry and lot ordering', () => {
  it('consumes soonest-expiring lots first, non-expiring last', async () => {
    const walletId = await freshWallet();
    const now = new Date();
    const forever = await credit(db, { walletId, amount: 10, source: 'purchase', now });
    const late = await credit(db, { walletId, amount: 10, source: 'purchase', expiresAt: new Date(now.getTime() + 300 * DAY), now });
    const soon = await credit(db, { walletId, amount: 10, source: 'grant', expiresAt: new Date(now.getTime() + 5 * DAY), now });
    const r = await reserve(db, { walletId, amount: 15, op: 'tts', now });
    expect(r.allocations).toEqual([
      { lotId: soon.lotId, amount: 10 },
      { lotId: late.lotId, amount: 5 },
    ]);
    await settle(db, r.id, 15);
    const lots = await db.select().from(schema.tokenLots).where(eq(schema.tokenLots.walletId, walletId)).orderBy(asc(schema.tokenLots.createdAt));
    const byId = new Map(lots.map((l) => [l.id, l.remaining]));
    expect(byId.get(soon.lotId)).toBe(0);
    expect(byId.get(late.lotId)).toBe(5);
    expect(byId.get(forever.lotId)).toBe(10);
  });

  it('expireGrants zeroes expired lots with expire rows and reports soonest expiry before that', async () => {
    const walletId = await freshWallet();
    const now = new Date();
    await credit(db, { walletId, amount: 10, source: 'grant', expiresAt: new Date(now.getTime() + DAY), now });
    await credit(db, { walletId, amount: 4, source: 'grant', expiresAt: new Date(now.getTime() + DAY), now });
    await credit(db, { walletId, amount: 20, source: 'purchase', expiresAt: new Date(now.getTime() + 30 * DAY), now });
    const before = await getBalance(db, walletId, { now });
    expect(before.nextExpiry).toEqual({ tokens: 14, expiresAt: new Date(now.getTime() + DAY) });
    expect(before.bySource).toEqual({ grant: 14, purchase: 20 });

    const later = new Date(now.getTime() + 2 * DAY);
    const result = await expireGrants(db, later);
    expect(result.tokensExpired).toBeGreaterThanOrEqual(14);
    const after = await getBalance(db, walletId, { now: later });
    expect(after).toMatchObject({ balance: 20, available: 20, bySource: { purchase: 20 } });
    const ledger = await listTransactions(db, walletId, { types: ['expire'] });
    expect(ledger.items.map((x) => x.amount).sort()).toEqual([-10, -4]);
    expect((await auditWallet(db, walletId)).ok).toBe(true);
    // Idempotent
    const again = await expireGrants(db, later);
    expect(await getBalance(db, walletId, { now: later })).toMatchObject({ balance: 20 });
    expect(again.tokensExpired).toBe(0);
  });

  it('tokens reserved before expiry are charged from the expiring lot, not expired', async () => {
    const walletId = await freshWallet();
    const now = new Date();
    const grant = await credit(db, { walletId, amount: 10, source: 'grant', expiresAt: new Date(now.getTime() + DAY), now });
    await credit(db, { walletId, amount: 50, source: 'purchase', now });
    const r = await reserve(db, { walletId, amount: 6, op: 'tts', now });
    expect(r.allocations).toEqual([{ lotId: grant.lotId, amount: 6 }]);

    const later = new Date(now.getTime() + 2 * DAY);
    await expireGrants(db, later);
    // Only the 4 unheld tokens of the grant expired.
    expect(await getBalance(db, walletId, { now: later })).toMatchObject({ balance: 56, reserved: 6, available: 50 });
    await settle(db, r.id, 6, { now: later });
    expect(await getBalance(db, walletId, { now: later })).toMatchObject({ balance: 50, reserved: 0, bySource: { purchase: 50 } });
    expect((await auditWallet(db, walletId)).ok).toBe(true);
  });

  it('released holds on an expired lot expire on the next sweep', async () => {
    const walletId = await freshWallet();
    const now = new Date();
    await credit(db, { walletId, amount: 10, source: 'grant', expiresAt: new Date(now.getTime() + DAY), now });
    const r = await reserve(db, { walletId, amount: 10, op: 'tts', now });
    const later = new Date(now.getTime() + 2 * DAY);
    expect((await expireGrants(db, later)).tokensExpired).toBe(0);
    await release(db, r.id, 'failed', { now: later });
    expect((await getBalance(db, walletId, { now: later })).balance).toBe(0);
    expect((await auditWallet(db, walletId)).ok).toBe(true);
  });

  it('reserve never uses expired tokens (lazy sweep)', async () => {
    const walletId = await freshWallet();
    const now = new Date();
    await credit(db, { walletId, amount: 10, source: 'grant', expiresAt: new Date(now.getTime() + DAY), now });
    const later = new Date(now.getTime() + 2 * DAY);
    await expect(reserve(db, { walletId, amount: 1, op: 'tts', now: later })).rejects.toBeInstanceOf(InsufficientTokensError);
    expect((await auditWallet(db, walletId)).ok).toBe(true);
  });

  it('expireStaleReservations releases reservations past their TTL', async () => {
    const walletId = await freshWallet();
    const now = new Date();
    await credit(db, { walletId, amount: 10, source: 'purchase', now });
    const r = await reserve(db, { walletId, amount: 4, op: 'tts', ttlSec: 60, now });
    expect(await expireStaleReservations(db, new Date(now.getTime() + 30_000))).toBe(0);
    expect(await expireStaleReservations(db, new Date(now.getTime() + 120_000))).toBeGreaterThanOrEqual(1);
    expect(await getReservation(db, r.id)).toMatchObject({ status: 'expired' });
    expect((await getBalance(db, walletId)).reserved).toBe(0);
  });

  it('expireStaleReservations charges (not refunds) a reservation whose job succeeded but never settled', async () => {
    const walletId = await freshWallet();
    const now = new Date();
    await credit(db, { walletId, amount: 10, source: 'purchase', now });
    const [job] = await db.insert(schema.jobs).values({ type: 'tts', queue: 'ai', status: 'succeeded', input: {}, tokensReserved: 4, tokensCharged: 3 }).returning();
    const r = await reserve(db, { walletId, amount: 4, op: 'tts', jobId: job!.id, ttlSec: 60, now });
    // The worker crashed between markSucceeded and settle; the sweep finds the stale hold.
    expect(await expireStaleReservations(db, new Date(now.getTime() + 120_000))).toBe(1);
    expect(await getReservation(db, r.id)).toMatchObject({ status: 'settled' });
    const bal = await getBalance(db, walletId);
    expect(bal.reserved).toBe(0);
    expect(bal.balance).toBe(7);
    expect((await auditWallet(db, walletId)).ok).toBe(true);
  });
});

describe('debit and ledger listing', () => {
  it('debit is idempotent per key and fails with 402 when short', async () => {
    const walletId = await freshWallet();
    await credit(db, { walletId, amount: 10, source: 'purchase' });
    const a = await debit(db, { walletId, amount: 6, idempotencyKey: 'template:x:y', refType: 'template_purchase' });
    const b = await debit(db, { walletId, amount: 6, idempotencyKey: 'template:x:y', refType: 'template_purchase' });
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(true);
    expect((await getBalance(db, walletId)).balance).toBe(4);
    await expect(debit(db, { walletId, amount: 5 })).rejects.toBeInstanceOf(InsufficientTokensError);
  });

  it('paginates the ledger newest first with a stable cursor', async () => {
    const walletId = await freshWallet();
    for (let i = 1; i <= 7; i += 1) await credit(db, { walletId, amount: i, source: 'adjust' });
    const p1 = await listTransactions(db, walletId, { limit: 3 });
    const p2 = await listTransactions(db, walletId, { limit: 3, cursor: p1.nextCursor! });
    const p3 = await listTransactions(db, walletId, { limit: 3, cursor: p2.nextCursor! });
    expect([...p1.items, ...p2.items, ...p3.items].map((x) => x.amount)).toEqual([7, 6, 5, 4, 3, 2, 1]);
    expect(p3.nextCursor).toBeNull();
    expect(p1.items[0]!.balanceAfter).toBe(28);
    await expect(listTransactions(db, walletId, { cursor: 'garbage' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
