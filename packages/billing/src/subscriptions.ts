import { and, desc, eq, gt, lte, plans, subscriptions, teams, users, type DbOrTx } from '@tadvingari/db';
import { AppError, endOfJalaliMonth, jalaliMonthKey, PLANS, planRank, type BillingPeriod, type PlanId } from '@tadvingari/shared';
import { getEffectivePlan } from './entitlements';
import { addJalaliMonths, periodMonths } from './time';
import type { CreditResult, WalletOwner } from './types';
import { credit, getOrCreateWallet } from './wallet';

export type SubscriptionRow = typeof subscriptions.$inferSelect;

/*
 * Subscriptions and monthly token grants.
 *  - Free plan: `monthlyTokens` once per Jalali month, expiring at the end of that month.
 *  - Paid plans: one grant per monthly cycle anchored at the subscription start (so a subscription
 *    bought on the 29th is not cut short), each expiring one month after its cycle start.
 * Every grant goes through `credit` with an idempotency key, so concurrent or repeated runs grant once.
 */

function ownerWhere(owner: WalletOwner) {
  return owner.type === 'user' ? and(eq(subscriptions.ownerType, 'user'), eq(subscriptions.userId, owner.userId)) : eq(subscriptions.teamId, owner.teamId);
}

export function subscriptionOwner(sub: Pick<SubscriptionRow, 'ownerType' | 'userId' | 'teamId'>): WalletOwner {
  return sub.ownerType === 'team' ? { type: 'team', teamId: sub.teamId! } : { type: 'user', userId: sub.userId! };
}

export async function planMonthlyTokens(db: DbOrTx, plan: PlanId): Promise<number> {
  const [row] = await db.select({ monthlyTokens: plans.monthlyTokens }).from(plans).where(eq(plans.id, plan));
  return row?.monthlyTokens ?? PLANS[plan].entitlements.monthlyTokens;
}

/**
 * Issue the plan's monthly tokens for the Jalali month of `now` (expire at the end of that month).
 * Idempotent per wallet + plan + month. Returns null when the plan grants no tokens.
 */
export async function grantMonthly(db: DbOrTx, input: { walletId: string; plan: PlanId; now?: Date }): Promise<CreditResult | null> {
  const now = input.now ?? new Date();
  const amount = await planMonthlyTokens(db, input.plan);
  if (amount <= 0) return null;
  const month = jalaliMonthKey(now);
  return credit(db, {
    walletId: input.walletId,
    amount,
    source: input.plan === 'free' ? 'grant' : 'subscription_grant',
    expiresAt: endOfJalaliMonth(now),
    refType: 'monthly_grant',
    refId: `${input.plan}:${month}`,
    descriptionFa: input.plan === 'free' ? 'هدیهٔ ماهانهٔ توکن' : `توکن ماهانهٔ پلن ${PLANS[input.plan].nameFa}`,
    idempotencyKey: `monthly:${input.plan}:${month}`,
    meta: { plan: input.plan, month },
    now,
  });
}

/** Start of the latest monthly cycle (anchored at `anchor`) that has begun by `now`. */
export function currentCycleStart(anchor: Date, now: Date): Date {
  let start = anchor;
  for (let i = 0; i < 1200; i += 1) {
    const next = addJalaliMonths(anchor, i + 1);
    if (next.getTime() > now.getTime()) return start;
    start = next;
  }
  return start;
}

/** Grant the subscription's tokens for the cycle containing `now` if not granted yet. */
export async function grantSubscriptionCycle(db: DbOrTx, subscriptionId: string, now: Date = new Date()): Promise<CreditResult | null> {
  return db.transaction(async (tx) => {
    const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId)).for('update');
    if (!sub || sub.status !== 'active' || sub.currentPeriodEnd.getTime() <= now.getTime()) return null;
    // Cycles are anchored at the subscription start (renewals extend the end, not the start).
    const cycle = currentCycleStart(sub.currentPeriodStart, now);
    if (sub.lastGrantAt && cycle.getTime() <= sub.lastGrantAt.getTime()) return null;
    const amount = await planMonthlyTokens(tx, sub.planId);
    await tx.update(subscriptions).set({ lastGrantAt: cycle }).where(eq(subscriptions.id, sub.id));
    if (amount <= 0) return null;
    const wallet = await getOrCreateWallet(tx, subscriptionOwner(sub));
    const expiresAt = addJalaliMonths(cycle, 1);
    return credit(tx, {
      walletId: wallet.id,
      amount,
      source: 'subscription_grant',
      expiresAt: expiresAt.getTime() > now.getTime() ? expiresAt : addJalaliMonths(now, 1),
      refType: 'subscription',
      refId: sub.id,
      descriptionFa: `توکن ماهانهٔ اشتراک ${PLANS[sub.planId].nameFa}`,
      idempotencyKey: `sub:${sub.id}:${cycle.toISOString()}`,
      meta: { plan: sub.planId, cycleStart: cycle.toISOString() },
      now,
    });
  });
}

/** Recompute the cached `users.plan` / `teams.plan` from active subscriptions. */
export async function syncPlanCache(db: DbOrTx, owner: WalletOwner, now: Date = new Date()): Promise<PlanId> {
  const active = await db
    .select({ planId: subscriptions.planId })
    .from(subscriptions)
    .where(and(ownerWhere(owner), eq(subscriptions.status, 'active'), gt(subscriptions.currentPeriodEnd, now)));
  const plan = active.reduce<PlanId>((best, s) => (planRank(s.planId) > planRank(best) ? s.planId : best), 'free');
  if (owner.type === 'user') await db.update(users).set({ plan }).where(eq(users.id, owner.userId));
  else await db.update(teams).set({ plan }).where(eq(teams.id, owner.teamId));
  return plan;
}

export interface ActivateSubscriptionInput {
  owner: WalletOwner;
  planId: Exclude<PlanId, 'free'>;
  period: BillingPeriod;
  paymentId?: string | null;
  now?: Date;
}

/**
 * Activate (or renew) a subscription after payment:
 *  - same plan already active → extend its period (renewal; grants keep their monthly anchor);
 *  - different plan → the old one is canceled immediately and a new one starts now.
 * Grants the first cycle's tokens and refreshes the plan cache.
 */
export async function activateSubscription(db: DbOrTx, input: ActivateSubscriptionInput): Promise<SubscriptionRow> {
  const now = input.now ?? new Date();
  const months = periodMonths(input.period);
  const sub = await db.transaction(async (tx) => {
    const active = await tx
      .select()
      .from(subscriptions)
      .where(and(ownerWhere(input.owner), eq(subscriptions.status, 'active'), gt(subscriptions.currentPeriodEnd, now)))
      .orderBy(desc(subscriptions.currentPeriodEnd))
      .for('update');
    const same = active.find((s) => s.planId === input.planId);
    for (const s of active) {
      if (s.id === same?.id) continue;
      await tx.update(subscriptions).set({ status: 'canceled', canceledAt: now, cancelAtPeriodEnd: false }).where(eq(subscriptions.id, s.id));
    }
    if (same) {
      const base = same.currentPeriodEnd.getTime() > now.getTime() ? same.currentPeriodEnd : now;
      const [row] = await tx
        .update(subscriptions)
        .set({
          currentPeriodEnd: addJalaliMonths(base, months),
          period: input.period,
          cancelAtPeriodEnd: false,
          canceledAt: null,
          lastPaymentId: input.paymentId ?? same.lastPaymentId,
        })
        .where(eq(subscriptions.id, same.id))
        .returning();
      return row!;
    }
    const [row] = await tx
      .insert(subscriptions)
      .values({
        ownerType: input.owner.type,
        userId: input.owner.type === 'user' ? input.owner.userId : null,
        teamId: input.owner.type === 'team' ? input.owner.teamId : null,
        planId: input.planId,
        period: input.period,
        status: 'active',
        currentPeriodStart: now,
        currentPeriodEnd: addJalaliMonths(now, months),
        lastPaymentId: input.paymentId ?? null,
      })
      .returning();
    return row!;
  });
  await grantSubscriptionCycle(db, sub.id, now);
  await syncPlanCache(db, input.owner, now);
  const [fresh] = await db.select().from(subscriptions).where(eq(subscriptions.id, sub.id));
  return fresh!;
}

/** Cancel at period end (the plan stays active until `currentPeriodEnd`). */
export async function cancelSubscription(db: DbOrTx, input: { subscriptionId: string; owner: WalletOwner; now?: Date }): Promise<SubscriptionRow> {
  const now = input.now ?? new Date();
  const [row] = await db
    .update(subscriptions)
    .set({ cancelAtPeriodEnd: true, canceledAt: now })
    .where(and(eq(subscriptions.id, input.subscriptionId), ownerWhere(input.owner), eq(subscriptions.status, 'active')))
    .returning();
  if (!row) throw new AppError('NOT_FOUND', { messageFa: 'اشتراک فعالی با این مشخصات پیدا نشد.' });
  return row;
}

/** Undo a pending cancellation. */
export async function resumeSubscription(db: DbOrTx, input: { subscriptionId: string; owner: WalletOwner; now?: Date }): Promise<SubscriptionRow> {
  const now = input.now ?? new Date();
  const [row] = await db
    .update(subscriptions)
    .set({ cancelAtPeriodEnd: false, canceledAt: null })
    .where(and(eq(subscriptions.id, input.subscriptionId), ownerWhere(input.owner), eq(subscriptions.status, 'active'), gt(subscriptions.currentPeriodEnd, now)))
    .returning();
  if (!row) throw new AppError('NOT_FOUND', { messageFa: 'اشتراک فعالی با این مشخصات پیدا نشد.' });
  return row;
}

export async function listSubscriptions(db: DbOrTx, owner: WalletOwner): Promise<SubscriptionRow[]> {
  return db.select().from(subscriptions).where(ownerWhere(owner)).orderBy(desc(subscriptions.createdAt));
}

/**
 * End subscriptions whose period is over (canceled if cancellation was requested, else expired)
 * and refresh the owners' plan cache. With `owner`, only that owner's subscriptions.
 */
export async function expireSubscriptions(db: DbOrTx, now: Date = new Date(), owner?: WalletOwner): Promise<number> {
  const due = await db
    .select()
    .from(subscriptions)
    .where(and(owner ? ownerWhere(owner) : undefined, eq(subscriptions.status, 'active'), lte(subscriptions.currentPeriodEnd, now)));
  for (const s of due) {
    await db
      .update(subscriptions)
      .set({ status: s.cancelAtPeriodEnd ? 'canceled' : 'expired' })
      .where(and(eq(subscriptions.id, s.id), eq(subscriptions.status, 'active')));
    await syncPlanCache(db, subscriptionOwner(s), now);
  }
  return due.length;
}

/** Grant due cycles of every active subscription. Returns the number of new grants. */
export async function runSubscriptionGrants(db: DbOrTx, now: Date = new Date()): Promise<number> {
  const active = await db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(eq(subscriptions.status, 'active'), gt(subscriptions.currentPeriodEnd, now)));
  let n = 0;
  for (const s of active) {
    const r = await grantSubscriptionCycle(db, s.id, now);
    if (r && !r.duplicate) n += 1;
  }
  return n;
}

/**
 * Lazily make sure the owner received this month's tokens (called when a wallet is viewed or used):
 * due subscription cycles, the free monthly gift for personal wallets on the free plan, and a
 * Jalali-month grant for plans set without a subscription (admin/manual).
 */
export async function ensureMonthlyGrants(db: DbOrTx, input: { owner: WalletOwner; now?: Date }): Promise<CreditResult[]> {
  const now = input.now ?? new Date();
  const owner = input.owner;
  const out: CreditResult[] = [];
  const active = await db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(ownerWhere(owner), eq(subscriptions.status, 'active'), gt(subscriptions.currentPeriodEnd, now)));
  for (const s of active) {
    const r = await grantSubscriptionCycle(db, s.id, now);
    if (r) out.push(r);
  }
  // A paid period that ended since the last maintenance sweep still has status 'active' and left
  // the plan cache at its paid plan; end it now, or the stale cache reads as an admin-set
  // ("manual") plan below and hands out a fresh unpaid monthly grant.
  if (active.length === 0) await expireSubscriptions(db, now, owner);
  const effective =
    owner.type === 'user'
      ? await getEffectivePlan(db, { userId: owner.userId }, now)
      : await getEffectivePlan(db, { userId: '00000000-0000-0000-0000-000000000000', teamId: owner.teamId }, now);
  if (effective.subscriptionId) return out;
  if (effective.plan === 'free' && owner.type === 'team') return out;
  const wallet = await getOrCreateWallet(db, owner);
  const r = await grantMonthly(db, { walletId: wallet.id, plan: effective.plan, now });
  if (r) out.push(r);
  return out;
}
