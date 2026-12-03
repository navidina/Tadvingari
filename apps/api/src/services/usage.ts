import { ensureMonthlyGrants, getBalance, getEffectivePlan, getOrCreateWallet, getRenderQuota, type WalletOwner } from '@tadvingari/billing';
import { and, eq, gte, inArray, isNull, schema, sql, type DbOrTx } from '@tadvingari/db';
import { endOfJalaliMonth, jalaliMonthKey, startOfJalaliMonth, type JobType, type PlanId } from '@tadvingari/shared';

export interface UsageSummary {
  /** Jalali month key, e.g. '1405-09'. */
  period: string;
  periodStart: string;
  periodEnd: string;
  plan: PlanId;
  teamId: string | null;
  renderMinutes: { limit: number; used: number; remaining: number; renders: number };
  tokens: {
    balance: number;
    reserved: number;
    available: number;
    spentThisPeriod: number;
    grantedThisPeriod: number;
    nextExpiry: { tokens: number; expiresAt: string } | null;
  };
  jobs: { type: JobType; succeeded: number; failed: number; tokensCharged: number }[];
  exportsThisPeriod: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Render minutes, tokens and jobs of the current Jalali month for a user (or a team context). */
export async function usageSummary(db: DbOrTx, ctx: { userId: string; teamId: string | null; owner: WalletOwner }, now: Date): Promise<UsageSummary> {
  const start = startOfJalaliMonth(now);
  await ensureMonthlyGrants(db, { owner: ctx.owner, now });
  const wallet = await getOrCreateWallet(db, ctx.owner);
  const [balance, quota, plan] = await Promise.all([
    getBalance(db, wallet.id, { now }),
    getRenderQuota(db, { userId: ctx.userId, teamId: ctx.teamId }, now),
    getEffectivePlan(db, { userId: ctx.userId, teamId: ctx.teamId }, now),
  ]);
  const tx = schema.walletTransactions;
  const [flows] = await db
    .select({
      spent: sql<number>`coalesce(-sum(${tx.amount}) FILTER (WHERE ${tx.type} = 'settle'), 0)::int`,
      granted: sql<number>`coalesce(sum(${tx.amount}) FILTER (WHERE ${tx.type} IN ('grant', 'subscription_grant', 'referral_bonus')), 0)::int`,
    })
    .from(tx)
    .where(and(eq(tx.walletId, wallet.id), gte(tx.createdAt, start)));

  const j = schema.jobs;
  const scope = ctx.teamId ? eq(j.teamId, ctx.teamId) : and(eq(j.userId, ctx.userId), isNull(j.teamId));
  const jobRows = await db
    .select({
      type: j.type,
      succeeded: sql<number>`count(*) FILTER (WHERE ${j.status} = 'succeeded')::int`,
      failed: sql<number>`count(*) FILTER (WHERE ${j.status} = 'failed')::int`,
      tokens: sql<number>`coalesce(sum(${j.tokensCharged}) FILTER (WHERE ${j.status} = 'succeeded'), 0)::int`,
    })
    .from(j)
    .where(and(scope, gte(j.createdAt, start), inArray(j.status, ['succeeded', 'failed'])))
    .groupBy(j.type)
    .orderBy(j.type);

  return {
    period: jalaliMonthKey(now),
    periodStart: start.toISOString(),
    periodEnd: endOfJalaliMonth(now).toISOString(),
    plan: plan.plan,
    teamId: ctx.teamId,
    renderMinutes: {
      limit: round1(quota.limitSec / 60),
      used: round1(quota.usedSec / 60),
      remaining: round1(quota.remainingSec / 60),
      renders: quota.renders,
    },
    tokens: {
      balance: balance.balance,
      reserved: balance.reserved,
      available: balance.available,
      spentThisPeriod: flows?.spent ?? 0,
      grantedThisPeriod: flows?.granted ?? 0,
      nextExpiry: balance.nextExpiry ? { tokens: balance.nextExpiry.tokens, expiresAt: balance.nextExpiry.expiresAt.toISOString() } : null,
    },
    jobs: jobRows.map((r) => ({ type: r.type, succeeded: r.succeeded, failed: r.failed, tokensCharged: r.tokens })),
    exportsThisPeriod: jobRows.find((r) => r.type === 'render')?.succeeded ?? 0,
  };
}
