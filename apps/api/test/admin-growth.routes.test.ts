import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, schema } from '@tadvingari/db';
import { createTestApp, type TestApp, type TestUser } from './helpers';

let t: TestApp;
let admin: TestUser;
let ipSeq = 0;
const ip = () => `10.77.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`;

beforeAll(async () => {
  t = await createTestApp('admin_growth');
  admin = await t.createUser({ role: 'admin' });
});
afterAll(async () => {
  await t?.close();
});

const A = () => t.auth(admin);

/** Log in through OTP so the user has a refresh-token session. */
async function otpLogin(phone: string) {
  const r = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone }, remoteAddress: ip() });
  const v = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone, code: r.json().devCode } });
  expect(v.statusCode, v.body).toBe(200);
  return v.json() as { accessToken: string; refreshToken: string; user: { id: string } };
}

describe('admin access control', () => {
  it('requires an authenticated, DB-verified admin on every route', async () => {
    expect((await t.app.inject({ url: '/v1/admin/_health' })).json()).toEqual({ ok: true, area: 'admin' });
    for (const url of ['/v1/admin/users', '/v1/admin/pricing', '/v1/admin/kpis', '/v1/admin/reports', '/v1/admin/jobs/overview', '/v1/admin/audit-log', '/v1/admin/waitlist']) {
      expect((await t.app.inject({ url })).statusCode, url).toBe(401);
    }
    const user = await t.createUser();
    expect((await t.app.inject({ url: '/v1/admin/users', headers: t.auth(user) })).statusCode).toBe(403);
    // Demoted admin: token still says admin, DB says user.
    const demoted = await t.createUser({ role: 'admin' });
    await t.db.update(schema.users).set({ role: 'user' }).where(eq(schema.users.id, demoted.id));
    expect((await t.app.inject({ url: '/v1/admin/users', headers: t.auth(demoted) })).statusCode).toBe(403);
    expect((await t.app.inject({ url: '/v1/admin/summary', headers: A() })).statusCode).toBe(200);
  });
});

describe('admin: users & token adjustments', () => {
  it('searches users by phone (Persian digits ok), name and id', async () => {
    const u = await t.createUser({ phone: '09187654321', name: 'نگار کریمی' });
    const byPhone = await t.app.inject({ url: `/v1/admin/users?q=${encodeURIComponent('۰۹۱۸۷۶۵۴۳۲۱')}`, headers: A() });
    expect(byPhone.json().items.map((x: { id: string }) => x.id)).toEqual([u.id]);
    const byName = await t.app.inject({ url: `/v1/admin/users?q=${encodeURIComponent('کریمی')}`, headers: A() });
    expect(byName.json().items.map((x: { id: string }) => x.id)).toContain(u.id);
    const detail = await t.app.inject({ url: `/v1/admin/users/${u.id}`, headers: A() });
    expect(detail.json()).toMatchObject({ user: { id: u.id, name: 'نگار کریمی' }, wallet: { balance: 0 }, payments: { count: 0 } });
    const page = await t.app.inject({ url: '/v1/admin/users?limit=1', headers: A() });
    expect(page.json().items).toHaveLength(1);
    expect(page.json().nextBefore).toBeTruthy();
  });

  it('adjusts tokens with an "adjust" ledger entry and an audit log entry', async () => {
    const u = await t.createUser();
    const plus = await t.app.inject({ method: 'POST', url: `/v1/admin/users/${u.id}/tokens`, headers: A(), payload: { amount: 50, reason: 'جبران خطای رندر', idempotencyKey: 'ticket-1001' } });
    expect(plus.statusCode, plus.body).toBe(200);
    expect(plus.json()).toMatchObject({ duplicate: false, balance: 50 });
    // Same idempotency key → no double credit.
    const again = await t.app.inject({ method: 'POST', url: `/v1/admin/users/${u.id}/tokens`, headers: A(), payload: { amount: 50, reason: 'جبران خطای رندر', idempotencyKey: 'ticket-1001' } });
    expect(again.json()).toMatchObject({ duplicate: true, balance: 50 });
    const minus = await t.app.inject({ method: 'POST', url: `/v1/admin/users/${u.id}/tokens`, headers: A(), payload: { amount: -20, reason: 'اصلاح اشتباه' } });
    expect(minus.json().balance).toBe(30);
    const tooMuch = await t.app.inject({ method: 'POST', url: `/v1/admin/users/${u.id}/tokens`, headers: A(), payload: { amount: -1000, reason: 'آزمون' } });
    expect(tooMuch.statusCode).toBe(402);
    expect((await t.app.inject({ method: 'POST', url: `/v1/admin/users/${u.id}/tokens`, headers: A(), payload: { amount: 0, reason: 'صفر' } })).statusCode).toBe(400);

    const txs = await t.db.select().from(schema.walletTransactions).where(eq(schema.walletTransactions.walletId, plus.json().walletId));
    expect(txs.filter((x) => x.type === 'adjust').map((x) => x.amount).sort((a, b) => a - b)).toEqual([-20, 50]);
    const audit = await t.app.inject({ url: `/v1/admin/audit-log?action=wallet.adjust&targetId=${u.id}`, headers: A() });
    expect(audit.json().items).toHaveLength(2);
    expect(audit.json().items[0]).toMatchObject({ actorType: 'admin', actorId: admin.id, targetType: 'user' });
    const wildcard = await t.app.inject({ url: '/v1/admin/audit-log?action=wallet.*', headers: A() });
    expect(wildcard.json().items.length).toBeGreaterThanOrEqual(2);
  });

  it('adjusts team wallets', async () => {
    const owner = await t.createUser();
    const [team] = await t.db.insert(schema.teams).values({ name: 'تیم', ownerId: owner.id }).returning();
    const res = await t.app.inject({ method: 'POST', url: `/v1/admin/teams/${team!.id}/tokens`, headers: A(), payload: { amount: 100, reason: 'هدیهٔ همکاری', expiresInDays: 30 } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().balance).toBe(100);
    expect((await t.app.inject({ url: '/v1/admin/teams', headers: A() })).json().items.find((x: { id: string }) => x.id === team!.id)).toMatchObject({ tokens: 100, members: 0 });
  });

  it('suspends a user (sessions revoked) and refuses self-demotion', async () => {
    const s = await otpLogin('09191234567');
    const res = await t.app.inject({ method: 'PATCH', url: `/v1/admin/users/${s.user.id}`, headers: A(), payload: { status: 'suspended' } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().user.status).toBe('suspended');
    const refresh = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: s.refreshToken } });
    expect(refresh.statusCode).toBe(401);
    const audit = await t.db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, 'admin.user_updated'), eq(schema.auditLog.targetId, s.user.id)));
    expect(audit).toHaveLength(1);
    expect((await t.app.inject({ method: 'PATCH', url: `/v1/admin/users/${admin.id}`, headers: A(), payload: { role: 'user' } })).statusCode).toBe(409);
    expect((await t.app.inject({ method: 'PATCH', url: `/v1/admin/users/${s.user.id}`, headers: A(), payload: { plan: 'pro' } })).json().user.plan).toBe('pro');
  });
});

describe('admin: pricing, plans and packages', () => {
  it('edits pricing_config with validation, history and package repricing', async () => {
    const before = (await t.app.inject({ url: '/v1/admin/pricing', headers: A() })).json();
    const fxKey = before.keys.find((k: { key: string }) => k.key === 'fx_rate_rial_per_usd');
    expect(fxKey).toMatchObject({ affectsTokenPrice: true });
    const oldFx = Number(fxKey.value);
    const pkgsBefore = (await t.app.inject({ url: '/v1/admin/packages', headers: A() })).json();

    const res = await t.app.inject({ method: 'PUT', url: '/v1/admin/pricing/fx_rate_rial_per_usd', headers: A(), payload: { value: oldFx * 2, description: 'افزایش نرخ ارز' } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().packagesRepriced).toBeGreaterThan(0);
    expect(res.json().tokenPricing.pricePerTokenRial).toBeGreaterThan(before.tokenPricing.pricePerTokenRial);
    const pkgsAfter = (await t.app.inject({ url: '/v1/admin/packages', headers: A() })).json();
    expect(pkgsAfter.items[0].priceRial).toBeGreaterThan(pkgsBefore.items[0].priceRial);

    const history = await t.app.inject({ url: '/v1/admin/pricing/history?key=fx_rate_rial_per_usd', headers: A() });
    expect(history.json().items[0]).toMatchObject({ key: 'fx_rate_rial_per_usd', changedById: admin.id });

    expect((await t.app.inject({ method: 'PUT', url: '/v1/admin/pricing/nope', headers: A(), payload: { value: 1 } })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'PUT', url: '/v1/admin/pricing/fx_rate_rial_per_usd', headers: A(), payload: { value: -5 } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'PUT', url: '/v1/admin/pricing/op_costs', headers: A(), payload: { value: { not_an_op: 3 } } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'PUT', url: '/v1/admin/pricing/referral_referrer_tokens', headers: A(), payload: { value: 30 } })).json().value).toBe(30);
    const audit = await t.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'admin.pricing_config_set'));
    expect(audit.length).toBeGreaterThanOrEqual(2);
  });

  it('edits plans (entitlements merged) and token packages', async () => {
    const res = await t.app.inject({ method: 'PATCH', url: '/v1/admin/plans/business', headers: A(), payload: { entitlements: { maxTeamMembers: 25 }, featuresFa: ['تا ۲۵ عضو'] } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().plan.entitlements).toMatchObject({ maxTeamMembers: 25, apiAccess: true, teams: true });
    expect((await t.app.inject({ method: 'PATCH', url: '/v1/admin/plans/business', headers: A(), payload: { entitlements: { bogus: 1 } } })).statusCode).toBe(400);

    const created = await t.app.inject({ method: 'POST', url: '/v1/admin/packages', headers: A(), payload: { id: 'mega', nameFa: 'بستهٔ بزرگ', tokens: 5000, discountPercent: 30 } });
    expect(created.statusCode, created.body).toBe(201);
    const price = created.json().package.priceRial;
    expect(price).toBeGreaterThan(0);
    expect((await t.app.inject({ method: 'POST', url: '/v1/admin/packages', headers: A(), payload: { id: 'mega', nameFa: 'تکراری', tokens: 10 } })).statusCode).toBe(409);
    const patched = await t.app.inject({ method: 'PATCH', url: '/v1/admin/packages/mega', headers: A(), payload: { tokens: 10_000 } });
    expect(patched.json().package.priceRial).toBeGreaterThan(price);
    expect((await t.app.inject({ method: 'PATCH', url: '/v1/admin/packages/none', headers: A(), payload: { active: false } })).statusCode).toBe(404);
  });
});

describe('abuse reports', () => {
  it('lets anyone report; anonymous copyright claims need a contact', async () => {
    const reasons = await t.app.inject({ url: '/v1/reports/reasons' });
    expect(reasons.json().reasons.find((r: { reason: string }) => r.reason === 'copyright').labelFa).toBeTruthy();
    const noContact = await t.app.inject({ method: 'POST', url: '/v1/reports', payload: { targetType: 'project', targetId: 'x', reason: 'copyright' }, remoteAddress: ip() });
    expect(noContact.statusCode).toBe(400);
    const anon = await t.app.inject({ method: 'POST', url: '/v1/reports', payload: { targetType: 'template', targetId: 'motion.title', reason: 'copyright', contact: '۰۹۱۲۳۴۵۶۷۸۹' }, remoteAddress: ip() });
    expect(anon.statusCode, anon.body).toBe(201);
    expect(anon.json().report).not.toHaveProperty('reporterContact');
  });

  it('dedupes open reports of the same user and rate limits anonymous reporters', async () => {
    const u = await t.createUser();
    const body = { targetType: 'user', targetId: admin.id, reason: 'spam', description: 'پیام تبلیغاتی' };
    const first = await t.app.inject({ method: 'POST', url: '/v1/reports', headers: t.auth(u), payload: body });
    expect(first.statusCode).toBe(201);
    const second = await t.app.inject({ method: 'POST', url: '/v1/reports', headers: t.auth(u), payload: body });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ duplicate: true, report: { id: first.json().report.id } });
    expect((await t.app.inject({ url: '/v1/reports/mine', headers: t.auth(u) })).json().items).toHaveLength(1);

    const addr = '10.99.0.1';
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      codes.push((await t.app.inject({ method: 'POST', url: '/v1/reports', payload: { targetType: 'asset', targetId: `a-${i}`, reason: 'spam' }, remoteAddress: addr })).statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it('admin review workflow with takedown and audit', async () => {
    const owner = await t.createUser();
    const [project] = await t.db.insert(schema.projects).values({ ownerType: 'user', userId: owner.id, title: 'ویدیوی ناقض' }).returning();
    const reporter = await t.createUser();
    const r = (await t.app.inject({ method: 'POST', url: '/v1/reports', headers: t.auth(reporter), payload: { targetType: 'project', targetId: project!.id, reason: 'copyright', description: 'موسیقی من بدون اجازه' } })).json().report;

    const list = await t.app.inject({ url: '/v1/admin/reports?status=open', headers: A() });
    expect(list.json().items.map((x: { id: string }) => x.id)).toContain(r.id);
    expect(list.json().counts.open).toBeGreaterThanOrEqual(1);
    const one = await t.app.inject({ url: `/v1/admin/reports/${r.id}`, headers: A() });
    expect(one.json().report).toMatchObject({ reporterId: reporter.id });

    expect((await t.app.inject({ method: 'POST', url: `/v1/admin/reports/${r.id}/transition`, headers: A(), payload: { status: 'reviewing', action: 'takedown' } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'POST', url: `/v1/admin/reports/${r.id}/transition`, headers: A(), payload: { status: 'reviewing' } })).json().report.status).toBe('reviewing');
    const done = await t.app.inject({ method: 'POST', url: `/v1/admin/reports/${r.id}/transition`, headers: A(), payload: { status: 'resolved', action: 'takedown', note: 'محتوا حذف شد' } });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({ report: { status: 'resolved', resolutionNote: 'محتوا حذف شد', handledById: admin.id }, takedown: { applied: true } });
    const [p] = await t.db.select().from(schema.projects).where(eq(schema.projects.id, project!.id));
    expect(p!.deletedAt).not.toBeNull();
    // resolved → dismissed is not a valid transition.
    expect((await t.app.inject({ method: 'POST', url: `/v1/admin/reports/${r.id}/transition`, headers: A(), payload: { status: 'dismissed' } })).statusCode).toBe(409);
    const audit = await t.db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, r.id));
    expect(audit.length).toBeGreaterThanOrEqual(2);
  });
});

describe('waitlist', () => {
  it('joins with phone or email, dedupes and returns the position + count', async () => {
    const addr = ip();
    const missing = await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { name: 'بی‌نام' }, remoteAddress: addr });
    expect(missing.statusCode).toBe(400);
    const a = await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { phone: '۰۹۳۵۱۱۱۲۲۳۳', name: 'رضا', role: 'creator', utm: { utm_source: 'instagram', utm_campaign: 'launch' } }, remoteAddress: addr });
    expect(a.statusCode, a.body).toBe(201);
    expect(a.json()).toMatchObject({ joined: true, alreadyJoined: false, position: 1, positionFa: '۱' });
    const b = await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { email: 'Ali@Example.com', role: 'business', source: 'telegram' }, remoteAddress: addr });
    expect(b.json().position).toBe(2);
    const dupPhone = await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { phone: '09351112233' }, remoteAddress: addr });
    expect(dupPhone.statusCode).toBe(200);
    expect(dupPhone.json()).toMatchObject({ alreadyJoined: true, position: 1 });
    const dupEmail = await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { email: 'ali@example.COM' }, remoteAddress: addr });
    expect(dupEmail.json().alreadyJoined).toBe(true);
    expect((await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { phone: '09351112234', utm: { evil: 'x' } }, remoteAddress: addr })).statusCode).toBe(400);
    expect((await t.app.inject({ url: '/v1/waitlist/count' })).json()).toEqual({ count: 2, countFa: '۲' });
    const [row] = await t.db.select().from(schema.waitlistEntries).where(eq(schema.waitlistEntries.phone, '09351112233'));
    expect(row).toMatchObject({ source: 'instagram', role: 'creator' });
    const ev = await t.db.select().from(schema.analyticsEvents).where(eq(schema.analyticsEvents.event, 'waitlist_joined'));
    expect(ev).toHaveLength(2);
  });

  it('rate limits sign-ups per IP (10/hour)', async () => {
    const addr = '10.98.0.1';
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { email: `u${i}@rate.test` }, remoteAddress: addr })).statusCode);
    expect(codes[10]).toBe(429);
  });

  it('admin lists and exports CSV (formula-safe, UTF-8 BOM)', async () => {
    await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { email: 'csv@example.com', name: '=HYPERLINK("http://x")' }, remoteAddress: ip() });
    const list = await t.app.inject({ url: '/v1/admin/waitlist?source=instagram', headers: A() });
    expect(list.json().items.map((x: { phone: string | null }) => x.phone)).toEqual(['09351112233']);
    const csv = await t.app.inject({ url: '/v1/admin/waitlist.csv', headers: A() });
    expect(csv.statusCode).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.body.startsWith('﻿id,createdAt,phone')).toBe(true);
    expect(csv.body).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv.body).toContain('رضا');
  });

  it('records «ready to pre-buy» (phase-0 gate), also for a returning visitor, and counts it in the KPIs', async () => {
    const fresh = await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { phone: '09357770001', presale: true }, remoteAddress: ip() });
    expect(fresh.statusCode, fresh.body).toBe(201);
    // Joined earlier without it, ticks it on a second visit.
    await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { phone: '09357770002' }, remoteAddress: ip() });
    const back = await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { phone: '09357770002', presale: true }, remoteAddress: ip() });
    expect(back.json().alreadyJoined).toBe(true);
    const rows = await t.db.select({ phone: schema.waitlistEntries.phone, presale: schema.waitlistEntries.presale }).from(schema.waitlistEntries).where(eq(schema.waitlistEntries.presale, true));
    expect(rows.map((r) => r.phone).sort()).toEqual(['09357770001', '09357770002']);
    expect((await t.app.inject({ method: 'POST', url: '/v1/waitlist', payload: { phone: '09357770003', presale: 'yes' }, remoteAddress: ip() })).statusCode).toBe(400);

    const list = await t.app.inject({ url: '/v1/admin/waitlist?presale=true', headers: A() });
    expect(list.json().presale).toBe(2);
    expect(list.json().items).toHaveLength(2);
    const csv = await t.app.inject({ url: '/v1/admin/waitlist.csv?presale=true', headers: A() });
    expect(csv.body.split('\n')[0]).toContain(',presale');
    expect(csv.body).toContain('09357770001');
    const kpis = await t.app.inject({ url: '/v1/admin/kpis', headers: A() });
    expect(kpis.json().waitlist.presaleIntent).toBe(2);
  });
});

describe('analytics ingestion', () => {
  it('accepts batched client events, drops server-only/unknown ones', async () => {
    const anon = await t.app.inject({
      method: 'POST',
      url: '/v1/analytics/events',
      payload: { anonymousId: 'anon_abc12345', events: [{ event: 'page_view', props: { path: '/pricing' } }, { event: 'signup' }, { event: 'made_up' }] },
    });
    expect(anon.statusCode, anon.body).toBe(202);
    expect(anon.json()).toEqual({ accepted: 1, dropped: 2, droppedEvents: ['signup', 'made_up'] });
    const rows = await t.db.select().from(schema.analyticsEvents).where(eq(schema.analyticsEvents.anonymousId, 'anon_abc12345'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: null, event: 'page_view', props: { path: '/pricing' } });

    const u = await t.createUser();
    const signed = await t.app.inject({ method: 'POST', url: '/v1/analytics/events', headers: t.auth(u), payload: { events: [{ event: 'project_opened', props: { projectId: 'p1' }, ts: '2026-01-01T00:00:00Z' }] } });
    expect(signed.json().accepted).toBe(1);
    const [mine] = await t.db.select().from(schema.analyticsEvents).where(eq(schema.analyticsEvents.userId, u.id));
    expect(mine!.props).toMatchObject({ projectId: 'p1', clientTs: '2026-01-01T00:00:00Z' });
  });

  it('validates the batch', async () => {
    const noId = await t.app.inject({ method: 'POST', url: '/v1/analytics/events', payload: { events: [{ event: 'page_view' }] } });
    expect(noId.statusCode).toBe(400);
    expect(noId.json().error.messageFa).toBeTruthy();
    const tooMany = await t.app.inject({ method: 'POST', url: '/v1/analytics/events', payload: { anonymousId: 'anon_abc12345', events: Array.from({ length: 51 }, () => ({ event: 'page_view' })) } });
    expect(tooMany.statusCode).toBe(400);
    expect((await t.app.inject({ url: '/v1/analytics/events/allowed' })).json().events).toContain('export_started');
  });
});

describe('admin: jobs, maintenance', () => {
  it('summarizes the job queue', async () => {
    const u = await t.createUser();
    const now = Date.now();
    await t.db.insert(schema.jobs).values([
      { type: 'render', queue: 'render', status: 'succeeded', userId: u.id, input: {}, createdAt: new Date(now - 600_000), startedAt: new Date(now - 590_000), finishedAt: new Date(now - 560_000) },
      { type: 'render', queue: 'render', status: 'failed', userId: u.id, input: {}, error: { code: 'RENDER_FAILED', message: 'boom', messageFa: 'خطا' }, createdAt: new Date(now - 500_000), finishedAt: new Date(now - 400_000) },
      { type: 'transcribe', queue: 'ai', status: 'queued', userId: u.id, input: {}, createdAt: new Date(now - 120_000) },
    ]);
    const res = await t.app.inject({ url: '/v1/admin/jobs/overview?hours=1', headers: A() });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.byType.find((x: { type: string }) => x.type === 'render')).toMatchObject({ succeeded: 1, failed: 1, failureRate: 0.5, avgDurationSec: 30 });
    expect(body.backlog.queued).toBeGreaterThanOrEqual(1);
    expect(body.recentFailures[0]).toMatchObject({ type: 'render' });
    const list = await t.app.inject({ url: `/v1/admin/jobs?status=failed&userId=${u.id}`, headers: A() });
    expect(list.json().items).toHaveLength(1);
  });

  it('processes due account deletions on demand', async () => {
    const u = await t.createUser();
    await t.db.update(schema.users).set({ deletionRequestedAt: new Date(Date.now() - 15 * 86_400_000) }).where(eq(schema.users.id, u.id));
    const res = await t.app.inject({ method: 'POST', url: '/v1/admin/maintenance/account-deletions', headers: A() });
    expect(res.json().userIds).toContain(u.id);
    const [row] = await t.db.select().from(schema.users).where(eq(schema.users.id, u.id));
    expect(row!.status).toBe('deleted');
  });
});
