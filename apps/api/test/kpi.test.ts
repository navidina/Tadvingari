import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRICING_KEYS, readPricingConfig } from '@tadvingari/billing';
import { schema } from '@tadvingari/db';
import { computeKpis, tehranWeekStart, type KpiReport } from '../src/services/kpi';
import { createTestApp, type TestApp } from './helpers';

/*
 * KPI math on a hand-built fixture (docs/product/kpis.md). `now` is Wednesday 2026-06-10 12:30 Tehran,
 * so the current Tehran week starts Saturday 2026-06-06 and the previous one 2026-05-30.
 */
const NOW = new Date('2026-06-10T09:00:00Z');
const d = (iso: string) => new Date(iso);

let t: TestApp;
let report: KpiReport;
let fx: number;
const users: Record<string, string> = {};

beforeAll(async () => {
  t = await createTestApp('kpi', { overrides: { now: () => NOW } });
  const db = t.db;
  const mk = async (key: string, phone: string, createdAt: string, status: 'active' | 'suspended' = 'active') => {
    const [u] = await db.insert(schema.users).values({ phone, role: 'user', status, createdAt: d(createdAt) }).returning();
    users[key] = u!.id;
  };
  // Real users active "now".
  await mk('A', '09121000001', '2026-05-28T10:00:00Z');
  await mk('B', '09121000002', '2026-05-28T10:00:00Z');
  await mk('C', '09121000003', '2026-05-28T10:00:00Z');
  await mk('D', '09121000004', '2026-05-28T10:00:00Z');
  await mk('E', '09121000005', '2026-05-28T10:00:00Z', 'suspended');
  await mk('F', '09121000006', '2026-05-28T10:00:00Z');
  await mk('G', '09121000007', '2026-05-28T10:00:00Z');
  // Retention cohorts.
  await mk('R1', '09121000011', '2026-05-01T10:00:00Z'); // Fri → cohort week 2026-04-25
  await mk('R2', '09121000012', '2026-05-02T10:00:00Z'); // Sat → cohort week 2026-05-02
  await mk('R3', '09121000013', '2026-05-03T10:00:00Z'); // Sun → cohort week 2026-05-02
  // Signed up after `now` — invisible at asOf.
  await mk('Z', '09121000099', '2026-07-01T10:00:00Z');

  const [team] = await db.insert(schema.teams).values({ name: 'تیم کسب‌وکار', ownerId: users.D!, plan: 'business' }).returning();
  await db.insert(schema.teamMembers).values({ teamId: team!.id, userId: users.D!, role: 'owner' });
  await db.insert(schema.teamMembers).values({ teamId: team!.id, userId: users.B!, role: 'editor' });
  const [key] = await db.insert(schema.apiKeys).values({ teamId: team!.id, createdById: users.D!, name: 'k', prefix: 'tdv_x', keyHash: 'h'.repeat(64), scopes: ['render'] }).returning();

  const render = (user: string, versionId: string, finishedAt: string, extra: Partial<typeof schema.jobs.$inferInsert> = {}) => ({
    type: 'render' as const,
    queue: 'render',
    status: 'succeeded' as const,
    userId: users[user]!,
    input: { versionId, quality: '720p' },
    createdAt: new Date(d(finishedAt).getTime() - 60_000),
    startedAt: new Date(d(finishedAt).getTime() - 30_000),
    finishedAt: d(finishedAt),
    ...extra,
  });
  await db.insert(schema.jobs).values([
    // Current week (2026-06-06…): A exports v1 twice (re-render = one video) and v2.
    render('A', 'v1', '2026-06-08T10:00:00Z'),
    render('A', 'v1', '2026-06-08T11:00:00Z'),
    render('A', 'v2', '2026-06-09T10:00:00Z'),
    // B through the API (team job).
    render('B', 'v3', '2026-06-07T10:00:00Z', { apiKeyId: key!.id, teamId: team!.id }),
    // Tehran week boundary: 2026-06-05T21:00Z = Sat 00:30 Tehran → current week…
    render('D', 'v6', '2026-06-05T21:00:00Z'),
    // …and 2026-06-05T20:00Z = Fri 23:30 Tehran → previous week.
    render('C', 'v5', '2026-06-05T20:00:00Z'),
    render('C', 'v4', '2026-06-02T10:00:00Z'),
    // Failed renders do not count.
    render('A', 'v9', '2026-06-09T12:00:00Z', { status: 'failed' }),
    // Suspended user's activity is ignored for WAU.
    render('E', 'v10', '2026-06-09T12:00:00Z'),
    // Retention: R3 active (a job) on day 12.9.
    { type: 'transcribe', queue: 'ai', status: 'succeeded', userId: users.R3!, input: {}, createdAt: d('2026-05-16T09:00:00Z'), finishedAt: d('2026-05-16T09:01:00Z'), providerCostUsd: 0 },
    // AI provider cost inside the 30-day window.
    { type: 'transcribe', queue: 'ai', status: 'succeeded', userId: users.F!, input: {}, createdAt: d('2026-06-01T09:00:00Z'), finishedAt: d('2026-06-01T09:02:00Z'), providerCostUsd: 0.05, tokensCharged: 2 },
  ]);

  await db.insert(schema.analyticsEvents).values([
    { userId: users.G!, event: 'project_opened', ts: d('2026-06-09T10:00:00Z'), props: {} }, // active
    { userId: users.F!, event: 'page_view', ts: d('2026-06-09T10:00:00Z'), props: {} }, // page views are not activity
    { userId: users.E!, event: 'project_opened', ts: d('2026-06-09T10:00:00Z'), props: {} }, // suspended
    { userId: null, anonymousId: 'anon-12345678', event: 'project_opened', ts: d('2026-06-09T10:00:00Z'), props: {} },
    { userId: users.R1!, event: 'export_started', ts: d('2026-05-09T10:00:00Z'), props: {} }, // day 8 → retained
    { userId: users.R2!, event: 'project_opened', ts: d('2026-05-03T10:00:00Z'), props: {} }, // day 1
    { userId: users.R2!, event: 'project_opened', ts: d('2026-05-20T10:00:00Z'), props: {} }, // day 18
    { userId: users.A!, event: 'project_opened', ts: d('2026-06-11T10:00:00Z'), props: {} }, // after now
  ]);

  // Payments: A paid within 30 days (with invoice), B long ago, E suspended.
  const pay = async (user: string, paidAt: string, subtotal: number, seq: number) => {
    const [p] = await db
      .insert(schema.payments)
      .values({ userId: users[user]!, purpose: 'token_package', gateway: 'mock', amountRial: Math.round(subtotal * 1.1), status: 'paid', paidAt: d(paidAt) })
      .returning();
    await db.insert(schema.invoices).values({
      number: `T-${seq}`,
      fiscalYear: 1405,
      seq,
      paymentId: p!.id,
      userId: users[user]!,
      seller: {},
      items: [],
      subtotalRial: subtotal,
      vatPercent: 10,
      vatRial: Math.round(subtotal * 0.1),
      totalRial: Math.round(subtotal * 1.1),
    });
  };
  await pay('A', '2026-06-01T10:00:00Z', 1_000_000, 1);
  await pay('B', '2026-04-01T10:00:00Z', 5_000_000, 2);
  await pay('E', '2026-06-02T10:00:00Z', 2_000_000, 3);

  // Subscriptions: D's team business (active) → D paying + 1 business customer; C's personal one canceled.
  await db.insert(schema.subscriptions).values([
    { ownerType: 'team', teamId: team!.id, planId: 'business', status: 'active', currentPeriodStart: d('2026-06-01T00:00:00Z'), currentPeriodEnd: d('2026-07-01T00:00:00Z') },
    { ownerType: 'user', userId: users.C!, planId: 'business', status: 'canceled', currentPeriodStart: d('2026-06-01T00:00:00Z'), currentPeriodEnd: d('2026-07-01T00:00:00Z') },
    { ownerType: 'user', userId: users.F!, planId: 'pro', status: 'active', currentPeriodStart: d('2026-04-01T00:00:00Z'), currentPeriodEnd: d('2026-05-01T00:00:00Z') }, // expired
  ]);

  await db.insert(schema.waitlistEntries).values([
    { phone: '09129990001', source: 'instagram', createdAt: d('2026-06-08T10:00:00Z') },
    { email: 'x@example.com', utm: { utm_source: 'telegram' }, createdAt: d('2026-05-01T10:00:00Z') },
    { phone: '09121000001', createdAt: d('2026-06-09T10:00:00Z') }, // A — converted
    { phone: '09129990009', source: 'instagram', createdAt: d('2026-07-01T10:00:00Z') }, // after now
  ]);

  fx = Number((await readPricingConfig(db)).get(PRICING_KEYS.fxRate));
  report = await computeKpis(db, NOW);
});
afterAll(async () => {
  await t?.close();
});

describe('KPIs (docs/product/kpis.md)', () => {
  it('uses Tehran time and Saturday-start weeks', async () => {
    expect(report.currentWeekStart).toBe('2026-06-06');
    expect(await tehranWeekStart(t.db, d('2026-06-05T20:29:00Z'))).toBe('2026-05-30');
    expect(await tehranWeekStart(t.db, d('2026-06-05T20:30:00Z'))).toBe('2026-06-06');
  });

  it('weekly exported videos: unique (project, version) renders, split in-app / API', () => {
    expect(report.weeklyExportedVideos.currentWeek).toEqual({
      weekStart: '2026-06-06',
      exportedVideos: 5, // v1 (rendered twice), v2, v3 (API), v6 (Sat 00:30 Tehran), v10 — the failed v9 is excluded
      exportedInApp: 4,
      exportedViaApi: 1,
      renderJobs: 6,
      exportingUsers: 4,
    });
    expect(report.weeklyExportedVideos.lastCompleteWeek).toEqual({
      weekStart: '2026-05-30',
      exportedVideos: 2,
      exportedInApp: 2,
      exportedViaApi: 0,
      renderJobs: 2,
      exportingUsers: 1,
    });
  });

  it('WAU: real active users (no admins, suspended, anonymous or page-view-only)', () => {
    // A, B, C, D (render jobs), G (event). F only page_view (its AI job is 9 days old).
    expect(report.wau).toBe(5);
    const thisWeek = report.wauWeekly.find((w) => w.weekStart === '2026-06-06');
    expect(thisWeek?.activeUsers).toBe(4); // A, B, D, G
  });

  it('week-2 retention per signup cohort (complete cohorts only)', () => {
    expect(report.week2Retention.cohorts).toEqual([
      { cohortWeek: '2026-04-25', signups: 1, retainedWeek2: 1, week2RetentionPct: 100 },
      { cohortWeek: '2026-05-02', signups: 2, retainedWeek2: 1, week2RetentionPct: 50 },
    ]);
  });

  it('paying users as % of WAU', () => {
    // A (paid 9 days ago) and D (owner of a team with an active subscription). E suspended, B too old.
    expect(report.payingUsers).toEqual({ payingUsers: 2, wau: 5, payingPctOfWau: 40 });
  });

  it('AI cash gross margin and business customers', () => {
    const cost = Math.round(0.05 * fx);
    // Pre-VAT subtotals paid in the last 30 days (A and E; B is older). Cash is cash, whatever the account status.
    expect(report.aiGrossMargin.cash.revenueRial).toBe(3_000_000);
    expect(report.aiGrossMargin.cash.providerCostRial).toBe(cost);
    expect(report.aiGrossMargin.cash.cashGrossMargin).toBeCloseTo(1 - cost / 3_000_000, 4);
    expect(report.businessCustomers).toEqual({ businessCustomers: 1, apiActiveTeams: 1 });
  });

  it('waitlist size, by source and conversion', () => {
    expect(report.waitlist).toMatchObject({ waitlistEntries: 3, waitlistLast7d: 2, waitlistConverted: 1 });
    expect(report.waitlist.bySource).toEqual([
      { source: 'direct', entries: 1, last7d: 1 },
      { source: 'instagram', entries: 1, last7d: 1 },
      { source: 'telegram', entries: 1, last7d: 0 },
    ]);
    // A–G and R1–R3 exist at asOf (Z signs up later; the seeded admin is not a real user).
    expect(report.waitlist.registeredUsers).toBe(10);
  });

  it('is served to admins at /v1/analytics/kpis and /v1/admin/kpis', async () => {
    const admin = await t.createUser({ role: 'admin', phone: '09121000100' });
    const token = await t.tokenFor(admin, { now: NOW });
    const res = await t.app.inject({ url: '/v1/analytics/kpis', headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().wau).toBe(5);
    const asOf = await t.app.inject({ url: '/v1/admin/kpis?asOf=2026-06-01T00:00:00Z', headers: { authorization: `Bearer ${token}` } });
    expect(asOf.json().currentWeekStart).toBe('2026-05-30');
    const user = await t.createUser({ phone: '09121000101' });
    expect((await t.app.inject({ url: '/v1/analytics/kpis', headers: { authorization: `Bearer ${await t.tokenFor(user, { now: NOW })}` } })).statusCode).toBe(403);
  });
});
