import { credit, getConfigNumber, getOrCreateWallet, type PaymentSucceededEvent } from '@tadvingari/billing';
import { and, desc, eq, gte, inArray, lt, schema, sql, type DbOrTx } from '@tadvingari/db';
import { AppError, createReadableCode, maskPhone } from '@tadvingari/shared';

/*
 * Referral program (معرفی به دوستان) and affiliates (همکاری در فروش / اینفلوئنسرها).
 *
 *  - Every user has a readable referral code (`users.referral_code`, generated lazily).
 *  - Signing up with `?ref=<code>` (a user code or an active affiliate code) creates a `referrals`
 *    row and credits the referee a small welcome bonus.
 *  - The referrer is rewarded once, when the referee's FIRST payment succeeds (billing
 *    `onPaymentSucceeded` hook): pending → rewarded + bonus tokens to the referrer's wallet.
 *  - Affiliate referees generate a commission (percent of the pre-VAT amount) on every payment
 *    within the affiliate's commission window: pending → approved (after a hold) → paid (payout).
 * Amounts are configurable through `pricing_config` (admin pricing editor).
 */

export const REFERRAL_CONFIG_KEYS = {
  referrerTokens: 'referral_referrer_tokens',
  refereeTokens: 'referral_referee_tokens',
  bonusExpiryDays: 'referral_bonus_expiry_days',
  affiliateHoldDays: 'affiliate_commission_hold_days',
} as const;

export const REFERRAL_DEFAULTS = {
  referrerTokens: 20,
  refereeTokens: 5,
  bonusExpiryDays: 90,
  affiliateHoldDays: 14,
} as const;

export interface ReferralConfig {
  referrerTokens: number;
  refereeTokens: number;
  bonusExpiryDays: number;
  affiliateHoldDays: number;
}

export async function getReferralConfig(db: DbOrTx): Promise<ReferralConfig> {
  const [referrerTokens, refereeTokens, bonusExpiryDays, affiliateHoldDays] = await Promise.all([
    getConfigNumber(db, REFERRAL_CONFIG_KEYS.referrerTokens, REFERRAL_DEFAULTS.referrerTokens),
    getConfigNumber(db, REFERRAL_CONFIG_KEYS.refereeTokens, REFERRAL_DEFAULTS.refereeTokens),
    getConfigNumber(db, REFERRAL_CONFIG_KEYS.bonusExpiryDays, REFERRAL_DEFAULTS.bonusExpiryDays),
    getConfigNumber(db, REFERRAL_CONFIG_KEYS.affiliateHoldDays, REFERRAL_DEFAULTS.affiliateHoldDays),
  ]);
  return {
    referrerTokens: Math.max(0, Math.floor(referrerTokens)),
    refereeTokens: Math.max(0, Math.floor(refereeTokens)),
    bonusExpiryDays: Math.max(1, Math.floor(bonusExpiryDays)),
    affiliateHoldDays: Math.max(0, Math.floor(affiliateHoldDays)),
  };
}

/** Canonical form of a referral/affiliate code (case-insensitive, Persian digits allowed). */
export function normalizeReferralCode(input: string): string {
  return input
    .trim()
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

export const AFFILIATE_CODE_RE = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;

/** Return the user's referral code, generating a unique one on first use. */
export async function ensureReferralCode(db: DbOrTx, userId: string): Promise<string> {
  const [u] = await db.select({ code: schema.users.referralCode }).from(schema.users).where(eq(schema.users.id, userId));
  if (!u) throw new AppError('NOT_FOUND');
  if (u.code) return u.code;
  for (let i = 0; i < 8; i += 1) {
    const code = createReadableCode(8);
    const taken = await db.select({ id: schema.affiliates.id }).from(schema.affiliates).where(eq(schema.affiliates.code, code)).limit(1);
    if (taken.length) continue;
    const updated = await db
      .update(schema.users)
      .set({ referralCode: code })
      .where(and(eq(schema.users.id, userId), sql`${schema.users.referralCode} IS NULL`))
      .returning({ code: schema.users.referralCode })
      .catch((err: unknown) => {
        // Unique violation → retry with another code.
        if ((err as { code?: string }).code === '23505') return [];
        throw err;
      });
    if (updated.length) return updated[0]!.code!;
    const [again] = await db.select({ code: schema.users.referralCode }).from(schema.users).where(eq(schema.users.id, userId));
    if (again?.code) return again.code;
  }
  throw new AppError('INTERNAL', { message: 'could not allocate a referral code' });
}

export interface ResolvedReferral {
  code: string;
  referrerId: string;
  affiliateId: string | null;
}

/** Resolve a signup code: an active affiliate code first, then a user referral code. */
export async function resolveReferralCode(db: DbOrTx, raw: string): Promise<ResolvedReferral | null> {
  const code = normalizeReferralCode(raw);
  if (code.length < 3) return null;
  const [aff] = await db
    .select({ id: schema.affiliates.id, userId: schema.affiliates.userId, status: schema.affiliates.status })
    .from(schema.affiliates)
    .where(eq(schema.affiliates.code, code))
    .limit(1);
  if (aff) return aff.status === 'active' ? { code, referrerId: aff.userId, affiliateId: aff.id } : null;
  const [u] = await db
    .select({ id: schema.users.id, status: schema.users.status })
    .from(schema.users)
    .where(eq(schema.users.referralCode, code))
    .limit(1);
  if (!u || u.status !== 'active') return null;
  return { code, referrerId: u.id, affiliateId: null };
}

export interface AttributionResult {
  referralId: string;
  referrerId: string;
  affiliateId: string | null;
  refereeBonus: number;
}

/**
 * Attribute a NEW user to a referral code (call right after signup). Idempotent per referee
 * (unique index); self-referral and unknown/inactive codes are ignored (returns null).
 */
export async function attributeSignup(db: DbOrTx, input: { refereeId: string; code: string; now?: Date }): Promise<AttributionResult | null> {
  const now = input.now ?? new Date();
  const resolved = await resolveReferralCode(db, input.code);
  if (!resolved || resolved.referrerId === input.refereeId) return null;
  const cfg = await getReferralConfig(db);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.referrals)
      .values({
        code: resolved.code,
        referrerId: resolved.referrerId,
        refereeId: input.refereeId,
        affiliateId: resolved.affiliateId,
        status: 'pending',
        // Affiliates earn a cash commission instead of tokens.
        referrerRewardTokens: resolved.affiliateId ? 0 : cfg.referrerTokens,
        refereeRewardTokens: cfg.refereeTokens,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) return null;
    await tx.update(schema.users).set({ referredById: resolved.referrerId }).where(eq(schema.users.id, input.refereeId));
    if (cfg.refereeTokens > 0) {
      const wallet = await getOrCreateWallet(tx, { type: 'user', userId: input.refereeId });
      await credit(tx, {
        walletId: wallet.id,
        amount: cfg.refereeTokens,
        source: 'referral_bonus',
        expiresAt: new Date(now.getTime() + cfg.bonusExpiryDays * 86_400_000),
        refType: 'referral',
        refId: row.id,
        descriptionFa: 'هدیهٔ عضویت با کد معرف',
        idempotencyKey: `referral:referee:${row.id}`,
        now,
      });
    }
    return { referralId: row.id, referrerId: resolved.referrerId, affiliateId: resolved.affiliateId, refereeBonus: cfg.refereeTokens };
  });
}

export interface PaymentRewardResult {
  referrerRewarded: { referralId: string; referrerId: string; tokens: number } | null;
  commission: { affiliateId: string; amountRial: number } | null;
}

/**
 * Billing payment-success hook: reward the referrer on the referee's first payment and record the
 * affiliate commission. Safe to run more than once per payment (conditional transitions,
 * idempotent credit, unique commission per payment).
 */
export async function handleReferralPayment(db: DbOrTx, event: PaymentSucceededEvent, now: Date = new Date()): Promise<PaymentRewardResult> {
  const result: PaymentRewardResult = { referrerRewarded: null, commission: null };
  if (!event.userId) return result;
  const [ref] = await db.select().from(schema.referrals).where(eq(schema.referrals.refereeId, event.userId)).limit(1);
  if (!ref) return result;
  const cfg = await getReferralConfig(db);

  await db.transaction(async (tx) => {
    const [won] = await tx
      .update(schema.referrals)
      .set({ status: 'rewarded', qualifiedAt: sql`coalesce(${schema.referrals.qualifiedAt}, ${now})`, rewardedAt: now })
      .where(and(eq(schema.referrals.id, ref.id), inArray(schema.referrals.status, ['pending', 'qualified'])))
      .returning();
    if (!won) return;
    const [referrer] = await tx.select({ status: schema.users.status }).from(schema.users).where(eq(schema.users.id, won.referrerId));
    if (won.referrerRewardTokens > 0 && referrer?.status === 'active') {
      const wallet = await getOrCreateWallet(tx, { type: 'user', userId: won.referrerId });
      await credit(tx, {
        walletId: wallet.id,
        amount: won.referrerRewardTokens,
        source: 'referral_bonus',
        expiresAt: new Date(now.getTime() + cfg.bonusExpiryDays * 86_400_000),
        refType: 'referral',
        refId: won.id,
        descriptionFa: 'پاداش معرفی دوست',
        idempotencyKey: `referral:referrer:${won.id}`,
        meta: { paymentId: event.paymentId },
        now,
      });
    }
    result.referrerRewarded = { referralId: won.id, referrerId: won.referrerId, tokens: won.referrerRewardTokens };
  });

  if (ref.affiliateId) {
    const [aff] = await db.select().from(schema.affiliates).where(eq(schema.affiliates.id, ref.affiliateId));
    const withinWindow = aff && event.paidAt.getTime() <= ref.createdAt.getTime() + aff.commissionDays * 86_400_000;
    if (aff && aff.status === 'active' && withinWindow) {
      const subtotal = typeof event.meta.subtotalRial === 'number' ? event.meta.subtotalRial : event.amountRial;
      const amountRial = Math.floor((subtotal * aff.commissionPercent) / 100);
      if (amountRial > 0) {
        const inserted = await db
          .insert(schema.affiliateCommissions)
          .values({ affiliateId: aff.id, paymentId: event.paymentId, amountRial, status: 'pending', createdAt: now })
          .onConflictDoNothing()
          .returning({ id: schema.affiliateCommissions.id });
        if (inserted.length) result.commission = { affiliateId: aff.id, amountRial };
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------------------------

export interface ReferralStats {
  signups: number;
  pending: number;
  rewarded: number;
  tokensEarned: number;
}

export async function referralStats(db: DbOrTx, referrerId: string): Promise<ReferralStats> {
  const [row] = await db
    .select({
      signups: sql<number>`count(*)::int`,
      pending: sql<number>`count(*) FILTER (WHERE ${schema.referrals.status} IN ('pending', 'qualified'))::int`,
      rewarded: sql<number>`count(*) FILTER (WHERE ${schema.referrals.status} = 'rewarded')::int`,
      tokensEarned: sql<number>`coalesce(sum(${schema.referrals.referrerRewardTokens}) FILTER (WHERE ${schema.referrals.status} = 'rewarded'), 0)::int`,
    })
    .from(schema.referrals)
    .where(eq(schema.referrals.referrerId, referrerId));
  return { signups: row?.signups ?? 0, pending: row?.pending ?? 0, rewarded: row?.rewarded ?? 0, tokensEarned: row?.tokensEarned ?? 0 };
}

export interface RefereeRow {
  id: string;
  name: string | null;
  phoneMasked: string;
  status: 'pending' | 'qualified' | 'rewarded' | 'rejected';
  rewardTokens: number;
  createdAt: string;
  rewardedAt: string | null;
}

export async function listReferees(db: DbOrTx, referrerId: string, opts: { limit?: number; before?: Date } = {}): Promise<RefereeRow[]> {
  const rows = await db
    .select({ r: schema.referrals, name: schema.users.name, phone: schema.users.phone })
    .from(schema.referrals)
    .innerJoin(schema.users, eq(schema.users.id, schema.referrals.refereeId))
    .where(and(eq(schema.referrals.referrerId, referrerId), opts.before ? lt(schema.referrals.createdAt, opts.before) : undefined))
    .orderBy(desc(schema.referrals.createdAt))
    .limit(Math.min(opts.limit ?? 50, 200));
  return rows.map(({ r, name, phone }) => ({
    id: r.id,
    name: name ? name.split(/\s+/)[0]! : null,
    phoneMasked: maskPhone(phone),
    status: r.status,
    rewardTokens: r.status === 'rewarded' ? r.referrerRewardTokens : 0,
    createdAt: r.createdAt.toISOString(),
    rewardedAt: r.rewardedAt?.toISOString() ?? null,
  }));
}

// ---------------------------------------------------------------------------------------------
// Affiliates
// ---------------------------------------------------------------------------------------------

export type AffiliateRow = typeof schema.affiliates.$inferSelect;

export interface AffiliateSummary {
  signups: number;
  payingReferees: number;
  commissions: { pendingRial: number; approvedRial: number; paidRial: number; count: number };
}

export async function affiliateSummary(db: DbOrTx, affiliateId: string): Promise<AffiliateSummary> {
  const [refs] = await db
    .select({
      signups: sql<number>`count(*)::int`,
      paying: sql<number>`count(*) FILTER (WHERE ${schema.referrals.status} = 'rewarded')::int`,
    })
    .from(schema.referrals)
    .where(eq(schema.referrals.affiliateId, affiliateId));
  const [c] = await db
    .select({
      pending: sql<number>`coalesce(sum(${schema.affiliateCommissions.amountRial}) FILTER (WHERE ${schema.affiliateCommissions.status} = 'pending'), 0)::float8`,
      approved: sql<number>`coalesce(sum(${schema.affiliateCommissions.amountRial}) FILTER (WHERE ${schema.affiliateCommissions.status} = 'approved'), 0)::float8`,
      paid: sql<number>`coalesce(sum(${schema.affiliateCommissions.amountRial}) FILTER (WHERE ${schema.affiliateCommissions.status} = 'paid'), 0)::float8`,
      count: sql<number>`count(*)::int`,
    })
    .from(schema.affiliateCommissions)
    .where(eq(schema.affiliateCommissions.affiliateId, affiliateId));
  return {
    signups: refs?.signups ?? 0,
    payingReferees: refs?.paying ?? 0,
    commissions: { pendingRial: c?.pending ?? 0, approvedRial: c?.approved ?? 0, paidRial: c?.paid ?? 0, count: c?.count ?? 0 },
  };
}

export function affiliateToDto(a: AffiliateRow) {
  return {
    id: a.id,
    userId: a.userId,
    displayName: a.displayName,
    code: a.code,
    commissionPercent: a.commissionPercent,
    commissionDays: a.commissionDays,
    instagramHandle: a.instagramHandle,
    ibanMasked: a.iban ? `${a.iban.slice(0, 4)}…${a.iban.slice(-4)}` : null,
    status: a.status,
    createdAt: a.createdAt.toISOString(),
  };
}

/** pending → approved for commissions older than the hold period (refund window). */
export async function approveDueCommissions(db: DbOrTx, opts: { now?: Date; affiliateId?: string } = {}): Promise<number> {
  const now = opts.now ?? new Date();
  const { affiliateHoldDays } = await getReferralConfig(db);
  const cutoff = new Date(now.getTime() - affiliateHoldDays * 86_400_000);
  const rows = await db
    .update(schema.affiliateCommissions)
    .set({ status: 'approved' })
    .where(
      and(
        eq(schema.affiliateCommissions.status, 'pending'),
        lt(schema.affiliateCommissions.createdAt, cutoff),
        opts.affiliateId ? eq(schema.affiliateCommissions.affiliateId, opts.affiliateId) : undefined,
      ),
    )
    .returning({ id: schema.affiliateCommissions.id });
  return rows.length;
}

/** Mark every approved commission of an affiliate as paid (after the bank transfer). */
export async function markCommissionsPaid(db: DbOrTx, input: { affiliateId: string; now?: Date }): Promise<{ count: number; amountRial: number }> {
  const now = input.now ?? new Date();
  const rows = await db
    .update(schema.affiliateCommissions)
    .set({ status: 'paid', paidAt: now })
    .where(and(eq(schema.affiliateCommissions.affiliateId, input.affiliateId), eq(schema.affiliateCommissions.status, 'approved')))
    .returning({ amountRial: schema.affiliateCommissions.amountRial });
  return { count: rows.length, amountRial: rows.reduce((s, r) => s + r.amountRial, 0) };
}

export interface PayoutReportRow {
  affiliateId: string;
  displayName: string;
  code: string;
  ibanPresent: boolean;
  iban: string | null;
  status: AffiliateRow['status'];
  payableRial: number;
  pendingRial: number;
  paidInRangeRial: number;
  commissionsInRange: number;
  revenueInRangeRial: number;
}

/**
 * Affiliate payout report: what is payable now (approved, unpaid), what is still on hold, and
 * activity in [from, to) (commissions created, paid, and the referred revenue).
 */
export async function affiliatePayoutReport(db: DbOrTx, range: { from: Date; to: Date }): Promise<PayoutReportRow[]> {
  const c = schema.affiliateCommissions;
  const rows = await db
    .select({
      a: schema.affiliates,
      payable: sql<number>`coalesce(sum(${c.amountRial}) FILTER (WHERE ${c.status} = 'approved'), 0)::float8`,
      pending: sql<number>`coalesce(sum(${c.amountRial}) FILTER (WHERE ${c.status} = 'pending'), 0)::float8`,
      paidInRange: sql<number>`coalesce(sum(${c.amountRial}) FILTER (WHERE ${c.status} = 'paid' AND ${c.paidAt} >= ${range.from} AND ${c.paidAt} < ${range.to}), 0)::float8`,
      inRange: sql<number>`count(${c.id}) FILTER (WHERE ${c.createdAt} >= ${range.from} AND ${c.createdAt} < ${range.to})::int`,
      revenue: sql<number>`coalesce(sum(${schema.payments.amountRial}) FILTER (WHERE ${c.createdAt} >= ${range.from} AND ${c.createdAt} < ${range.to}), 0)::float8`,
    })
    .from(schema.affiliates)
    .leftJoin(c, eq(c.affiliateId, schema.affiliates.id))
    .leftJoin(schema.payments, eq(schema.payments.id, c.paymentId))
    .groupBy(schema.affiliates.id)
    .orderBy(desc(sql`coalesce(sum(${c.amountRial}) FILTER (WHERE ${c.status} = 'approved'), 0)`), schema.affiliates.code);
  return rows.map((r) => ({
    affiliateId: r.a.id,
    displayName: r.a.displayName,
    code: r.a.code,
    ibanPresent: Boolean(r.a.iban),
    iban: r.a.iban,
    status: r.a.status,
    payableRial: r.payable,
    pendingRial: r.pending,
    paidInRangeRial: r.paidInRange,
    commissionsInRange: r.inRange,
    revenueInRangeRial: r.revenue,
  }));
}

/** Commissions of an affiliate (newest first). */
export async function listCommissions(db: DbOrTx, affiliateId: string, opts: { limit?: number; since?: Date } = {}) {
  const rows = await db
    .select()
    .from(schema.affiliateCommissions)
    .where(and(eq(schema.affiliateCommissions.affiliateId, affiliateId), opts.since ? gte(schema.affiliateCommissions.createdAt, opts.since) : undefined))
    .orderBy(desc(schema.affiliateCommissions.createdAt))
    .limit(Math.min(opts.limit ?? 100, 500));
  return rows.map((r) => ({
    id: r.id,
    paymentId: r.paymentId,
    amountRial: r.amountRial,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    paidAt: r.paidAt?.toISOString() ?? null,
  }));
}
