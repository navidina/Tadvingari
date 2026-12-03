import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, type Database } from '@tadvingari/db';
import type { TestDatabase } from '@tadvingari/db/testing';
import { endOfJalaliMonth, jalaliToDate, jalaliMonthKey } from '@tadvingari/shared';
import {
  activateSubscription,
  addJalaliMonths,
  assertTemplateAccess,
  auditWallet,
  cancelSubscription,
  canExport,
  checkRenderQuota,
  consumeRenderQuota,
  currentCycleStart,
  ensureMonthlyGrants,
  expireSubscriptions,
  exportPolicy,
  getBalance,
  getEffectivePlan,
  getExportPolicy,
  getOrCreateWallet,
  getRenderQuota,
  grantMonthly,
  listTransactions,
  queuePriority,
  recordRenderMinutes,
  recordRenderUsage,
  refundRenderSeconds,
  resumeSubscription,
  runBillingMaintenance,
  runSubscriptionGrants,
  watermarkRequired,
} from '../src/index';
import { createBillingTestDb, createTeam, createUser } from './helpers';

let t: TestDatabase;
let db: Database;

beforeAll(async () => {
  t = await createBillingTestDb('plans', true);
  db = t.db;
});
afterAll(async () => {
  await t?.drop();
});

// 15 Dey 1405, 10:00 Tehran
const NOW = jalaliToDate(1405, 10, 15, 10, 0, 0);

describe('jalali time helpers', () => {
  it('adds Jalali months keeping wall-clock time and clamping days', () => {
    expect(addJalaliMonths(jalaliToDate(1405, 6, 31, 12), 1)).toEqual(jalaliToDate(1405, 7, 30, 12));
    expect(addJalaliMonths(jalaliToDate(1405, 11, 30, 8), 1).getTime()).toBe(jalaliToDate(1405, 12, 29, 8).getTime());
    expect(addJalaliMonths(jalaliToDate(1405, 10, 15), 12)).toEqual(jalaliToDate(1406, 10, 15));
    expect(addJalaliMonths(jalaliToDate(1405, 1, 1), -1)).toEqual(jalaliToDate(1404, 12, 1));
  });

  it('finds the current monthly cycle start', () => {
    const anchor = jalaliToDate(1405, 7, 29, 9);
    expect(currentCycleStart(anchor, jalaliToDate(1405, 7, 30))).toEqual(anchor);
    expect(currentCycleStart(anchor, jalaliToDate(1405, 9, 2))).toEqual(jalaliToDate(1405, 8, 29, 9));
  });
});

describe('monthly grants', () => {
  it('grantMonthly is idempotent per month and expires at the end of the Jalali month', async () => {
    const u = await createUser(db);
    const w = await getOrCreateWallet(db, { type: 'user', userId: u.id });
    const [a, b] = await Promise.all([grantMonthly(db, { walletId: w.id, plan: 'free', now: NOW }), grantMonthly(db, { walletId: w.id, plan: 'free', now: NOW })]);
    expect([a!.duplicate, b!.duplicate].sort()).toEqual([false, true]);
    const bal = await getBalance(db, w.id, { now: NOW });
    expect(bal).toMatchObject({ balance: 10, bySource: { grant: 10 } });
    expect(bal.nextExpiry).toEqual({ tokens: 10, expiresAt: endOfJalaliMonth(NOW) });
    // Next month: new grant, old one expired by the sweep.
    const nextMonth = jalaliToDate(1405, 11, 2);
    const c = await grantMonthly(db, { walletId: w.id, plan: 'free', now: nextMonth });
    expect(c!.duplicate).toBe(false);
    expect(await getBalance(db, w.id, { now: nextMonth })).toMatchObject({ balance: 10 });
    expect((await auditWallet(db, w.id)).ok).toBe(true);
  });

  it('ensureMonthlyGrants gives free users their gift once a month', async () => {
    const u = await createUser(db);
    const owner = { type: 'user' as const, userId: u.id };
    expect(await ensureMonthlyGrants(db, { owner, now: NOW })).toHaveLength(1);
    const second = await ensureMonthlyGrants(db, { owner, now: NOW });
    expect(second.every((r) => r.duplicate)).toBe(true);
    const w = await getOrCreateWallet(db, owner);
    expect((await getBalance(db, w.id, { now: NOW })).balance).toBe(10);
  });

  it('teams on the free plan get no gift', async () => {
    const u = await createUser(db);
    const teamId = await createTeam(db, u.id);
    expect(await ensureMonthlyGrants(db, { owner: { type: 'team', teamId }, now: NOW })).toEqual([]);
  });
});

describe('subscriptions', () => {
  it('activation grants tokens, sets the plan cache and effective plan', async () => {
    const u = await createUser(db);
    const owner = { type: 'user' as const, userId: u.id };
    const sub = await activateSubscription(db, { owner, planId: 'pro', period: 'monthly', now: NOW });
    expect(sub).toMatchObject({ status: 'active', planId: 'pro', currentPeriodStart: NOW, currentPeriodEnd: addJalaliMonths(NOW, 1) });
    const eff = await getEffectivePlan(db, { userId: u.id }, NOW);
    expect(eff).toMatchObject({ plan: 'pro', subscriptionId: sub.id });
    expect(eff.entitlements.maxQuality).toBe('1080p');
    const [userRow] = await db.select().from(schema.users).where(eq(schema.users.id, u.id));
    expect(userRow!.plan).toBe('pro');
    const w = await getOrCreateWallet(db, owner);
    const bal = await getBalance(db, w.id, { now: NOW });
    expect(bal).toMatchObject({ balance: 200, bySource: { subscription_grant: 200 } });
    expect(bal.nextExpiry!.expiresAt).toEqual(addJalaliMonths(NOW, 1));
    // No free gift on top of a paid plan
    const extra = await ensureMonthlyGrants(db, { owner, now: NOW });
    expect(extra.every((r) => r.duplicate)).toBe(true);
  });

  it('renewal extends the period; yearly plans grant every month (once per cycle)', async () => {
    const u = await createUser(db);
    const owner = { type: 'user' as const, userId: u.id };
    const s1 = await activateSubscription(db, { owner, planId: 'pro', period: 'yearly', now: NOW });
    expect(s1.currentPeriodEnd).toEqual(addJalaliMonths(NOW, 12));
    expect(await runSubscriptionGrants(db, addJalaliMonths(NOW, 1))).toBeGreaterThanOrEqual(1);
    const s2 = await activateSubscription(db, { owner, planId: 'pro', period: 'monthly', now: addJalaliMonths(NOW, 2) });
    expect(s2.id).toBe(s1.id);
    expect(s2.currentPeriodEnd).toEqual(addJalaliMonths(NOW, 13));

    const w = await getOrCreateWallet(db, owner);
    const m3 = addJalaliMonths(NOW, 3);
    // Cycle 2 was granted by the renewal; repeated sweeps grant each cycle only once.
    for (const m of [1, 2, 3]) await runSubscriptionGrants(db, addJalaliMonths(NOW, m));
    await runSubscriptionGrants(db, m3);
    const grants = await listTransactions(db, w.id, { types: ['subscription_grant'], limit: 50 });
    expect(grants.items).toHaveLength(4);
    // Older grants expired, only the current cycle's tokens remain.
    expect(await getBalance(db, w.id, { now: m3 })).toMatchObject({ balance: 200 });
    expect((await auditWallet(db, w.id)).ok).toBe(true);
  });

  it('upgrade cancels the old plan immediately; cancel/resume; expiry falls back to free', async () => {
    const u = await createUser(db);
    const owner = { type: 'user' as const, userId: u.id };
    const pro = await activateSubscription(db, { owner, planId: 'pro', period: 'monthly', now: NOW });
    const biz = await activateSubscription(db, { owner, planId: 'business', period: 'monthly', now: NOW });
    const [oldRow] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, pro.id));
    expect(oldRow!.status).toBe('canceled');
    expect((await getEffectivePlan(db, { userId: u.id }, NOW)).plan).toBe('business');

    await cancelSubscription(db, { subscriptionId: biz.id, owner, now: NOW });
    await resumeSubscription(db, { subscriptionId: biz.id, owner, now: NOW });
    const canceled = await cancelSubscription(db, { subscriptionId: biz.id, owner, now: NOW });
    expect(canceled.cancelAtPeriodEnd).toBe(true);
    expect((await getEffectivePlan(db, { userId: u.id }, NOW)).plan).toBe('business');

    const after = addJalaliMonths(NOW, 1);
    expect(await expireSubscriptions(db, after)).toBeGreaterThanOrEqual(1);
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, biz.id));
    expect(row!.status).toBe('canceled');
    expect((await getEffectivePlan(db, { userId: u.id }, after)).plan).toBe('free');
    await expect(cancelSubscription(db, { subscriptionId: biz.id, owner })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('a lapsed subscription does not turn the stale plan cache into a free monthly grant', async () => {
    for (const planId of ['pro', 'business'] as const) {
      const u = await createUser(db);
      const owner = { type: 'user' as const, userId: u.id };
      const sub = await activateSubscription(db, { owner, planId, period: 'monthly', now: NOW });
      const w = await getOrCreateWallet(db, owner);
      // Period over, the 10-minute maintenance sweep has not run yet (cache still says the paid plan).
      const lapsed = new Date(sub.currentPeriodEnd.getTime() + 5 * 60_000);
      const grants = await ensureMonthlyGrants(db, { owner, now: lapsed });
      expect(grants.filter((g) => !g.duplicate)).toHaveLength(1); // only the free plan's gift
      const tx = await listTransactions(db, w.id, { limit: 50 });
      expect(tx.items.some((i) => String((i.meta as Record<string, unknown> | null)?.idempotencyKey ?? '').startsWith(`monthly:${planId}:`))).toBe(false);
      expect((await getBalance(db, w.id, { now: lapsed })).balance).toBe(10);
      expect((await getEffectivePlan(db, { userId: u.id }, lapsed)).plan).toBe('free');
      const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, sub.id));
      expect(row!.status).toBe('expired');
    }
  });

  it('team subscriptions fund the shared team wallet', async () => {
    const u = await createUser(db);
    const teamId = await createTeam(db, u.id);
    await activateSubscription(db, { owner: { type: 'team', teamId }, planId: 'business', period: 'monthly', now: NOW });
    const eff = await getEffectivePlan(db, { userId: u.id, teamId }, NOW);
    expect(eff.plan).toBe('business');
    expect(eff.entitlements.sharedWallet).toBe(true);
    expect((await getEffectivePlan(db, { userId: u.id }, NOW)).plan).toBe('free');
    const w = await getOrCreateWallet(db, { type: 'team', teamId });
    expect((await getBalance(db, w.id, { now: NOW })).balance).toBe(1000);
  });

  it('runBillingMaintenance is idempotent', async () => {
    const later = addJalaliMonths(NOW, 2);
    const first = await runBillingMaintenance(db, later);
    const second = await runBillingMaintenance(db, later);
    expect(first.subscriptionsEnded).toBeGreaterThanOrEqual(0);
    expect(second).toMatchObject({ subscriptionsEnded: 0, subscriptionGrants: 0, tokensExpired: 0, staleReservationsReleased: 0 });
  });
});

describe('entitlements', () => {
  it('export quality, watermark and HD-for-tokens', () => {
    expect(canExport('720p', 'free')).toBe(true);
    expect(canExport('1080p', 'free')).toBe(false);
    expect(canExport('1080p', 'pro')).toBe(true);
    expect(watermarkRequired('free')).toBe(true);
    expect(watermarkRequired('free', { paidWithTokens: true })).toBe(false);
    expect(watermarkRequired('business')).toBe(false);
    expect(exportPolicy('free', '720p', 90)).toEqual({ quality: '720p', watermark: true, tokens: 0 });
    expect(exportPolicy('free', '1080p', 90)).toEqual({ quality: '1080p', watermark: false, tokens: 2 });
    expect(exportPolicy('pro', '1080p', 600)).toEqual({ quality: '1080p', watermark: false, tokens: 0 });
    expect(queuePriority('free')).toBe('normal');
    expect(queuePriority('pro')).toBe('high');
    expect(() => assertTemplateAccess('free', { premium: true })).toThrowError(expect.objectContaining({ code: 'PLAN_REQUIRED' }));
    expect(() => assertTemplateAccess('pro', { premium: true })).not.toThrow();
    expect(() => assertTemplateAccess('free', { premium: false })).not.toThrow();
  });

  it('reads the HD export price from pricing_config', async () => {
    await db.insert(schema.pricingConfig).values({ key: 'hd_export_tokens_per_minute', value: 3 }).onConflictDoUpdate({ target: schema.pricingConfig.key, set: { value: 3 } });
    expect(await getExportPolicy(db, 'free', '1080p', 61)).toMatchObject({ tokens: 6 });
  });

  it('render quota per Jalali month: check, record, atomic consume, refund', async () => {
    const u = await createUser(db);
    const q0 = await getRenderQuota(db, u.id, NOW);
    expect(q0).toEqual({ period: jalaliMonthKey(NOW), limitSec: 30 * 60, usedSec: 0, remainingSec: 1800, renders: 0 });
    await recordRenderUsage(db, { userId: u.id, seconds: 600.2, now: NOW });
    const q1 = await recordRenderMinutes(db, { userId: u.id, minutes: 10, now: NOW });
    expect(q1).toMatchObject({ usedSec: 1201, remainingSec: 599, renders: 2 });
    await expect(checkRenderQuota(db, { userId: u.id, seconds: 600, now: NOW })).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED', status: 402 });
    await checkRenderQuota(db, { userId: u.id, seconds: 599, now: NOW });

    // Concurrent consumption never exceeds the limit.
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => consumeRenderQuota(db, { userId: u.id, seconds: 100, now: NOW })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
    const q2 = await getRenderQuota(db, u.id, NOW);
    expect(q2.usedSec).toBe(1701);
    await refundRenderSeconds(db, { userId: u.id, seconds: 100, now: NOW });
    expect((await getRenderQuota(db, u.id, NOW)).usedSec).toBe(1601);
    // New month resets
    expect((await getRenderQuota(db, u.id, jalaliToDate(1405, 11, 1, 1))).usedSec).toBe(0);
  });
});
