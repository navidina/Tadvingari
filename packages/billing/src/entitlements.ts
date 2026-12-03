import { and, desc, eq, gt, jobs, plans, renderUsage, sql, subscriptions, teams, users, type DbOrTx } from '@tadvingari/db';
import {
  AppError,
  formatNumber,
  jalaliMonthKey,
  PLANS,
  planRank,
  startedMinutes,
  type PlanEntitlements,
  type PlanId,
  type Quality,
} from '@tadvingari/shared';
import { getConfigNumber, PRICING_KEYS } from './pricing';
import type { EffectivePlan, RenderQuota } from './types';

/*
 * Plan entitlements. The `subscriptions` table is authoritative; `users.plan` / `teams.plan` are a
 * cache kept in sync by the subscription lifecycle (and may be raised manually by an admin), so the
 * effective plan is the higher of the active subscription and the cached plan.
 */

export interface PlanSubject {
  userId: string;
  teamId?: string | null;
}

/** Entitlements of a plan from the DB `plans` row (falls back to the shared constants). */
export async function getPlanEntitlements(db: DbOrTx, plan: PlanId): Promise<PlanEntitlements> {
  const [row] = await db.select({ entitlements: plans.entitlements }).from(plans).where(eq(plans.id, plan));
  return { ...PLANS[plan].entitlements, ...(row?.entitlements ?? {}) };
}

/** Effective plan for a user (or a team when `teamId` is given) from active subscriptions. */
export async function getEffectivePlan(db: DbOrTx, subject: PlanSubject, now: Date = new Date()): Promise<EffectivePlan> {
  const team = subject.teamId ?? null;
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        team ? eq(subscriptions.teamId, team) : and(eq(subscriptions.userId, subject.userId), eq(subscriptions.ownerType, 'user')),
        eq(subscriptions.status, 'active'),
        gt(subscriptions.currentPeriodEnd, now),
      ),
    )
    .orderBy(desc(subscriptions.currentPeriodEnd))
    .limit(1);
  let cached: PlanId = 'free';
  if (team) {
    const [t] = await db.select({ plan: teams.plan }).from(teams).where(eq(teams.id, team));
    cached = t?.plan ?? 'free';
  } else {
    const [u] = await db.select({ plan: users.plan }).from(users).where(eq(users.id, subject.userId));
    cached = u?.plan ?? 'free';
  }
  const subPlan: PlanId = sub?.planId ?? 'free';
  const plan = planRank(subPlan) >= planRank(cached) ? subPlan : cached;
  return {
    plan,
    entitlements: await getPlanEntitlements(db, plan),
    subscriptionId: sub && sub.planId === plan ? sub.id : null,
    periodEnd: sub && sub.planId === plan ? sub.currentPeriodEnd : null,
  };
}

const QUALITY_RANK: Record<Quality, number> = { '720p': 0, '1080p': 1 };

/** True if the plan exports `quality` without paying tokens. */
export function canExport(quality: Quality, plan: PlanId | PlanEntitlements): boolean {
  const ent = typeof plan === 'string' ? PLANS[plan].entitlements : plan;
  return QUALITY_RANK[quality] <= QUALITY_RANK[ent.maxQuality];
}

/** Whether an export must carry the watermark (paid HD exports never do). */
export function watermarkRequired(plan: PlanId | PlanEntitlements, opts: { paidWithTokens?: boolean } = {}): boolean {
  const ent = typeof plan === 'string' ? PLANS[plan].entitlements : plan;
  return ent.watermark && !opts.paidWithTokens;
}

export interface ExportPolicy {
  quality: Quality;
  watermark: boolean;
  /** Tokens to charge for this export (HD on plans that don't include it). */
  tokens: number;
}

export const DEFAULT_HD_EXPORT_TOKENS_PER_MINUTE = 1;

/**
 * Export policy: 720p is always free (watermarked on free); 1080p is included in Pro/Business and
 * otherwise costs `hd_export_tokens_per_minute` tokens per started output minute, without watermark.
 */
export function exportPolicy(
  plan: PlanId | PlanEntitlements,
  quality: Quality,
  durationSec: number,
  hdTokensPerMinute: number = DEFAULT_HD_EXPORT_TOKENS_PER_MINUTE,
): ExportPolicy {
  if (canExport(quality, plan)) return { quality, watermark: watermarkRequired(plan), tokens: 0 };
  const tokens = Math.max(1, startedMinutes(durationSec)) * hdTokensPerMinute;
  return { quality, watermark: watermarkRequired(plan, { paidWithTokens: true }), tokens };
}

/** exportPolicy with the per-minute HD price from pricing_config. */
export async function getExportPolicy(db: DbOrTx, plan: PlanId | PlanEntitlements, quality: Quality, durationSec: number): Promise<ExportPolicy> {
  const perMin = await getConfigNumber(db, PRICING_KEYS.hdExportTokensPerMinute, DEFAULT_HD_EXPORT_TOKENS_PER_MINUTE);
  return exportPolicy(plan, quality, durationSec, perMin);
}

export function canUsePremiumTemplates(plan: PlanId | PlanEntitlements): boolean {
  return (typeof plan === 'string' ? PLANS[plan].entitlements : plan).premiumTemplates;
}

/** Throws PLAN_REQUIRED when a premium template is used on a plan without premium access. */
export function assertTemplateAccess(plan: PlanId | PlanEntitlements, template: { premium: boolean }): void {
  if (template.premium && !canUsePremiumTemplates(plan)) {
    throw new AppError('PLAN_REQUIRED', { messageFa: 'این قالب ویژه است و برای استفاده از آن به پلن حرفه‌ای نیاز دارید.', details: { requiredPlan: 'pro' } });
  }
}

/** Queue priority level for jobs of this plan (matches @tadvingari/queue PRIORITY keys). */
export function queuePriority(plan: PlanId | PlanEntitlements): 'high' | 'normal' {
  return (typeof plan === 'string' ? PLANS[plan].entitlements : plan).priorityQueue ? 'high' : 'normal';
}

// ---------------------------------------------------------------------------------------------
// Render minutes quota (per user per Jalali month)
// ---------------------------------------------------------------------------------------------

async function quotaLimitSec(db: DbOrTx, subject: PlanSubject, now: Date): Promise<number> {
  const { entitlements } = await getEffectivePlan(db, subject, now);
  return entitlements.renderMinutesPerMonth * 60;
}

/** Render seconds used/remaining this Jalali month (limit from the effective plan of the context). */
export async function getRenderQuota(db: DbOrTx, subject: PlanSubject | string, now: Date = new Date()): Promise<RenderQuota> {
  const s: PlanSubject = typeof subject === 'string' ? { userId: subject } : subject;
  const period = jalaliMonthKey(now);
  const limitSec = await quotaLimitSec(db, s, now);
  const [row] = await db
    .select()
    .from(renderUsage)
    .where(and(eq(renderUsage.userId, s.userId), eq(renderUsage.period, period)));
  const usedSec = row?.secondsUsed ?? 0;
  return { period, limitSec, usedSec, remainingSec: Math.max(0, limitSec - usedSec), renders: row?.renders ?? 0 };
}

function quotaError(quota: RenderQuota, requestedSec: number): AppError {
  return new AppError('QUOTA_EXCEEDED', {
    messageFa: `سهمیهٔ رندر ماهانهٔ شما کافی نیست؛ ${formatNumber(Math.floor(quota.remainingSec / 60))} دقیقه باقی مانده است. با ارتقای پلن سهمیهٔ بیشتری بگیرید.`,
    details: { ...quota, requestedSec },
  });
}

/** Throws QUOTA_EXCEEDED (HTTP 402) when `seconds` more rendering does not fit this month's quota. */
export async function checkRenderQuota(db: DbOrTx, input: PlanSubject & { seconds: number; now?: Date }): Promise<RenderQuota> {
  const quota = await getRenderQuota(db, input, input.now);
  const sec = Math.ceil(Math.max(0, input.seconds));
  if (sec > quota.remainingSec) throw quotaError(quota, sec);
  return quota;
}

/**
 * Add rendered seconds to this month's usage (unconditional — the render already happened).
 * Returns the updated quota.
 */
export async function recordRenderUsage(db: DbOrTx, input: PlanSubject & { seconds: number; now?: Date }): Promise<RenderQuota> {
  const now = input.now ?? new Date();
  const period = jalaliMonthKey(now);
  const sec = Math.ceil(Math.max(0, input.seconds));
  await db
    .insert(renderUsage)
    .values({ userId: input.userId, teamId: input.teamId ?? null, period, secondsUsed: sec, renders: 1 })
    .onConflictDoUpdate({
      target: [renderUsage.userId, renderUsage.period],
      set: { secondsUsed: sql`${renderUsage.secondsUsed} + ${sec}`, renders: sql`${renderUsage.renders} + 1`, updatedAt: now },
    });
  return getRenderQuota(db, input, now);
}

/** Alias of recordRenderUsage taking minutes. */
export async function recordRenderMinutes(db: DbOrTx, input: PlanSubject & { minutes: number; now?: Date }): Promise<RenderQuota> {
  return recordRenderUsage(db, { userId: input.userId, teamId: input.teamId, seconds: input.minutes * 60, now: input.now });
}

/**
 * Atomically consume quota: adds `seconds` only if it still fits (safe under concurrency), else
 * throws QUOTA_EXCEEDED. Use before enqueueing a render; `refundRenderSeconds` on failure.
 */
export async function consumeRenderQuota(db: DbOrTx, input: PlanSubject & { seconds: number; now?: Date }): Promise<RenderQuota> {
  const now = input.now ?? new Date();
  const period = jalaliMonthKey(now);
  const sec = Math.ceil(Math.max(0, input.seconds));
  const limitSec = await quotaLimitSec(db, input, now);
  await db
    .insert(renderUsage)
    .values({ userId: input.userId, teamId: input.teamId ?? null, period, secondsUsed: 0, renders: 0 })
    .onConflictDoNothing();
  const updated = await db
    .update(renderUsage)
    .set({ secondsUsed: sql`${renderUsage.secondsUsed} + ${sec}`, renders: sql`${renderUsage.renders} + 1`, updatedAt: now })
    .where(and(eq(renderUsage.userId, input.userId), eq(renderUsage.period, period), sql`${renderUsage.secondsUsed} + ${sec} <= ${limitSec}`))
    .returning();
  if (updated.length === 0) throw quotaError(await getRenderQuota(db, input, now), sec);
  const row = updated[0]!;
  return { period, limitSec, usedSec: row.secondsUsed, remainingSec: Math.max(0, limitSec - row.secondsUsed), renders: row.renders };
}

/** Give back seconds consumed by `consumeRenderQuota` for a render that failed. */
export async function refundRenderSeconds(db: DbOrTx, input: PlanSubject & { seconds: number; now?: Date }): Promise<void> {
  const period = jalaliMonthKey(input.now ?? new Date());
  const sec = Math.ceil(Math.max(0, input.seconds));
  await db
    .update(renderUsage)
    .set({ secondsUsed: sql`greatest(${renderUsage.secondsUsed} - ${sec}, 0)`, renders: sql`greatest(${renderUsage.renders} - 1, 0)` })
    .where(and(eq(renderUsage.userId, input.userId), eq(renderUsage.period, period)));
}

/**
 * Render seconds taken from the monthly quota when a render was enqueued. Stored on the job row
 * (`jobs.input.renderQuota`) so the worker can true it up to the real length on success and give
 * it back on cancel / final failure (`settleRenderQuota`).
 */
export interface RenderQuotaHold {
  userId: string;
  period: string;
  seconds: number;
}

/** `jobs.input` key of the hold; `renderQuotaSettled` marks it as already reconciled. */
export const RENDER_QUOTA_INPUT_KEY = 'renderQuota';

/** consumeRenderQuota returning the hold to store on the job row. */
export async function holdRenderQuota(db: DbOrTx, input: PlanSubject & { seconds: number; now?: Date }): Promise<RenderQuotaHold> {
  const q = await consumeRenderQuota(db, input);
  return { userId: input.userId, period: q.period, seconds: Math.ceil(Math.max(0, input.seconds)) };
}

async function adjustUsage(db: DbOrTx, hold: RenderQuotaHold, deltaSec: number, dropRender: boolean): Promise<void> {
  if (deltaSec === 0 && !dropRender) return;
  await db
    .update(renderUsage)
    .set({
      secondsUsed: sql`greatest(${renderUsage.secondsUsed} + ${deltaSec}, 0)`,
      ...(dropRender ? { renders: sql`greatest(${renderUsage.renders} - 1, 0)` } : {}),
    })
    .where(and(eq(renderUsage.userId, hold.userId), eq(renderUsage.period, hold.period)));
}

/** Give a hold back that never reached a job row (insert / reservation failed). */
export async function refundRenderHold(db: DbOrTx, hold: RenderQuotaHold): Promise<void> {
  await adjustUsage(db, hold, -hold.seconds, true);
}

function parseHold(raw: unknown): RenderQuotaHold | null {
  if (!raw || typeof raw !== 'object') return null;
  const h = raw as Record<string, unknown>;
  if (typeof h.userId !== 'string' || typeof h.period !== 'string' || typeof h.seconds !== 'number') return null;
  return { userId: h.userId, period: h.period, seconds: h.seconds };
}

/**
 * Reconcile the quota hold of a render job exactly once: `actualSec` = rendered length (the
 * hold is trued up to it), `null` = the render produced nothing (canceled / failed: the hold is
 * refunded). Returns false when the job has no hold (or it was already reconciled).
 */
export async function settleRenderQuota(db: DbOrTx, jobId: string, actualSec: number | null): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(jobs)
      .set({ input: sql`${jobs.input} || jsonb_build_object('renderQuotaSettled', true)` })
      .where(
        and(
          eq(jobs.id, jobId),
          sql`${jobs.input} ? ${RENDER_QUOTA_INPUT_KEY}`,
          sql`coalesce((${jobs.input} ->> 'renderQuotaSettled')::boolean, false) = false`,
        ),
      )
      .returning({ input: jobs.input });
    const hold = parseHold((row?.input as Record<string, unknown> | undefined)?.[RENDER_QUOTA_INPUT_KEY]);
    if (!hold) return false;
    if (actualSec === null) await adjustUsage(tx, hold, -hold.seconds, true);
    else await adjustUsage(tx, hold, Math.ceil(Math.max(0, actualSec)) - hold.seconds, false);
    return true;
  });
}
