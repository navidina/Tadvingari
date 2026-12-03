import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { credit, getOrCreateWallet, onPaymentSucceeded, type PaymentSucceededEvent } from '@tadvingari/billing';
import { eq, schema } from '@tadvingari/db';
import { createTestApp, type TestApp, type TestUser } from './helpers';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp('billing', { env: { PUBLIC_BASE_URL: 'http://api.test', WEB_BASE_URL: 'http://web.test', PAYMENT_CALLBACK_URL: 'http://api.test/v1/payments/callback' } });
});
afterAll(async () => {
  await t?.close();
});

async function addTeamMember(teamId: string, user: TestUser, role: 'owner' | 'admin' | 'editor' | 'viewer') {
  await t.db.insert(schema.teamMembers).values({ teamId, userId: user.id, role });
}

async function createTeam(owner: TestUser): Promise<string> {
  const [team] = await t.db.insert(schema.teams).values({ name: 'تیم فروش', ownerId: owner.id }).returning();
  await addTeamMember(team!.id, owner, 'owner');
  return team!.id;
}

/** Follow the mock gateway: pay page → callback (as a browser would). */
async function payWithMock(redirectUrl: string, result: 'ok' | 'fail'): Promise<{ location: string; callbackUrl: string }> {
  const url = new URL(redirectUrl);
  expect(url.origin).toBe('http://api.test');
  const page = await t.app.inject({ url: `${url.pathname}${url.search}&result=${result}` });
  expect(page.statusCode).toBe(302);
  const callbackUrl = page.headers.location as string;
  expect(callbackUrl.startsWith('http://api.test/v1/payments/callback?')).toBe(true);
  const cb = new URL(callbackUrl);
  const res = await t.app.inject({ url: `${cb.pathname}${cb.search}`, headers: { accept: 'text/html' } });
  expect(res.statusCode).toBe(302);
  return { location: res.headers.location as string, callbackUrl: `${cb.pathname}${cb.search}` };
}

describe('wallet routes', () => {
  it('requires auth', async () => {
    const res = await t.app.inject({ url: '/v1/wallet' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.messageFa).toBeTruthy();
  });

  it('returns the balance with the monthly free gift and the ledger', async () => {
    const u = await t.createUser();
    const res = await t.app.inject({ url: '/v1/wallet', headers: t.auth(u) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ ownerType: 'user', balance: 10, reserved: 0, available: 10, bySource: { grant: 10 }, teamId: null });
    expect(body.nextExpiry.tokens).toBe(10);
    // Viewing again does not grant again.
    expect((await t.app.inject({ url: '/v1/wallet', headers: t.auth(u) })).json().balance).toBe(10);

    const tx = (await t.app.inject({ url: '/v1/wallet/transactions?limit=1', headers: t.auth(u) })).json();
    expect(tx.items).toHaveLength(1);
    expect(tx.items[0]).toMatchObject({ type: 'grant', typeLabelFa: 'هدیهٔ ماهانه', amount: 10, balanceAfter: 10 });
    expect(tx.nextCursor).toBeNull();
    const bad = await t.app.inject({ url: '/v1/wallet/transactions?type=nope', headers: t.auth(u) });
    expect(bad.statusCode).toBe(400);
  });

  it('estimates the token cost of an operation before running it', async () => {
    const u = await t.createUser();
    const res = await t.app.inject({ url: '/v1/wallet/estimate?op=transcribe&seconds=90', headers: t.auth(u) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ op: 'transcribe', tokens: 2, available: 10, sufficient: true, shortfall: 0, labelFa: 'زیرنویس فارسی خودکار', plan: 'free' });
    const vg = (await t.app.inject({ url: '/v1/wallet/estimate?op=video_gen&seconds=10', headers: t.auth(u) })).json();
    expect(vg).toMatchObject({ tokens: 80, sufficient: false, shortfall: 70, requiresConfirmation: true });
    expect((await t.app.inject({ url: '/v1/wallet/estimate?op=fly', headers: t.auth(u) })).statusCode).toBe(400);
  });

  it('lists packages publicly with volume discounts', async () => {
    const res = await t.app.inject({ url: '/v1/wallet/packages' });
    const items = res.json().items as { id: string; priceRial: number; listPriceRial: number; tokens: number }[];
    expect(items.map((p) => p.id)).toEqual(['starter', 'creator', 'growth', 'agency']);
    expect(items[3]!.priceRial).toBeLessThan(items[3]!.listPriceRial);
    expect((await t.app.inject({ url: '/v1/billing/packages' })).json().items).toEqual(items);
  });

  it('team context: members see the shared wallet, outsiders get 403, viewers cannot buy', async () => {
    const owner = await t.createUser();
    const viewer = await t.createUser();
    const outsider = await t.createUser();
    const teamId = await createTeam(owner);
    await addTeamMember(teamId, viewer, 'viewer');
    const teamHeaders = (u: TestUser) => ({ ...t.auth(u), 'x-team-id': teamId });

    const w = await t.app.inject({ url: '/v1/wallet', headers: teamHeaders(viewer) });
    expect(w.statusCode).toBe(200);
    expect(w.json()).toMatchObject({ ownerType: 'team', balance: 0, teamId });
    const denied = await t.app.inject({ url: '/v1/wallet', headers: teamHeaders(outsider) });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.messageFa).toBe('شما عضو این تیم نیستید.');
    const notUuid = await t.app.inject({ url: '/v1/wallet', headers: { ...t.auth(owner), 'x-team-id': 'abc' } });
    expect(notUuid.statusCode).toBe(403);

    const viewerBuy = await t.app.inject({ method: 'POST', url: '/v1/wallet/purchase', headers: teamHeaders(viewer), payload: { packageId: 'starter' } });
    expect(viewerBuy.statusCode).toBe(403);
    const ownerBuy = await t.app.inject({ method: 'POST', url: '/v1/wallet/purchase', headers: teamHeaders(owner), payload: { packageId: 'starter' } });
    expect(ownerBuy.statusCode).toBe(200);
    const { location } = await payWithMock(ownerBuy.json().redirectUrl, 'ok');
    expect(new URL(location).searchParams.get('status')).toBe('paid');
    expect((await t.app.inject({ url: '/v1/wallet', headers: teamHeaders(viewer) })).json().balance).toBe(50);
    // Personal wallet untouched (only the free gift).
    expect((await t.app.inject({ url: '/v1/wallet', headers: t.auth(owner) })).json().balance).toBe(10);
    // Team payments are visible to team billing members only.
    expect((await t.app.inject({ url: '/v1/billing/payments', headers: teamHeaders(owner) })).json().items).toHaveLength(1);
    expect((await t.app.inject({ url: '/v1/billing/payments', headers: teamHeaders(viewer) })).statusCode).toBe(403);
  });
});

describe('payments: package purchase through the mock gateway', () => {
  it('credits tokens exactly once on repeated callbacks and fires the success hook once', async () => {
    const events: PaymentSucceededEvent[] = [];
    const off = onPaymentSucceeded((e) => {
      events.push(e);
    });
    const u = await t.createUser();
    const start = await t.app.inject({
      method: 'POST',
      url: '/v1/wallet/purchase',
      headers: t.auth(u),
      payload: { packageId: 'starter', buyer: { buyerType: 'company', name: 'شرکت آزمون', nationalId: '10101234567', postalCode: '1234567890', address: 'تهران' } },
    });
    expect(start.statusCode).toBe(200);
    const s = start.json();
    expect(s.amountRial).toBe(s.subtotalRial + s.vatRial);
    expect(s.vatRial).toBe(Math.round(s.subtotalRial / 10));

    // The pay page renders in Persian for manual testing.
    const pageUrl = new URL(s.redirectUrl);
    const page = await t.app.inject({ url: `${pageUrl.pathname}${pageUrl.search}` });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.body).toContain('درگاه پرداخت آزمایشی');

    const { location, callbackUrl } = await payWithMock(s.redirectUrl, 'ok');
    const loc = new URL(location);
    expect(`${loc.origin}${loc.pathname}`).toBe('http://web.test/billing/result');
    expect(loc.searchParams.get('status')).toBe('paid');
    expect(loc.searchParams.get('paymentId')).toBe(s.paymentId);

    // Double callback (browser refresh / gateway retry), in parallel too.
    const repeats = await Promise.all([1, 2, 3].map(() => t.app.inject({ url: callbackUrl, headers: { accept: 'application/json' } })));
    for (const r of repeats) expect(r.json()).toMatchObject({ status: 'already_paid', ok: true });
    off();
    expect(events.filter((e) => e.paymentId === s.paymentId)).toHaveLength(1);

    const wallet = (await t.app.inject({ url: '/v1/wallet', headers: t.auth(u) })).json();
    expect(wallet.balance).toBe(10 + 50);
    const purchases = (await t.app.inject({ url: '/v1/wallet/transactions?type=purchase', headers: t.auth(u) })).json();
    expect(purchases.items).toHaveLength(1);

    const payment = (await t.app.inject({ url: `/v1/payments/${s.paymentId}`, headers: t.auth(u) })).json();
    expect(payment).toMatchObject({ status: 'paid', purpose: 'token_package', amountRial: s.amountRial, invoiceId: expect.any(String) });
    const other = await t.createUser();
    expect((await t.app.inject({ url: `/v1/payments/${s.paymentId}`, headers: t.auth(other) })).statusCode).toBe(404);
    expect((await t.app.inject({ url: '/v1/payments', headers: t.auth(u) })).json().items).toHaveLength(1);

    // Invoice: list, detail, HTML with bearer, signed link, buyer info is locked once set.
    const invoices = (await t.app.inject({ url: '/v1/invoices', headers: t.auth(u) })).json().items;
    expect(invoices).toHaveLength(1);
    const inv = invoices[0];
    expect(inv).toMatchObject({ id: payment.invoiceId, subtotalRial: s.subtotalRial, vatRial: s.vatRial, totalRial: s.amountRial, vatPercent: 10 });
    expect(inv.number).toMatch(/^\d{4}-\d{6}$/);
    expect(inv.buyer).toMatchObject({ buyerType: 'company', name: 'شرکت آزمون', nationalId: '10101234567' });
    const html = await t.app.inject({ url: `/v1/invoices/${inv.id}/html`, headers: t.auth(u) });
    expect(html.statusCode).toBe(200);
    expect(html.headers['content-type']).toContain('text/html');
    expect(html.body).toContain('dir="rtl"');
    expect(html.body).toContain('شرکت آزمون');
    expect(html.body).toContain('مالیات و عوارض ارزش افزوده');
    expect((await t.app.inject({ url: `/v1/invoices/${inv.id}/html` })).statusCode).toBe(401);
    expect((await t.app.inject({ url: `/v1/invoices/${inv.id}/html`, headers: t.auth(other) })).statusCode).toBe(404);
    const link = (await t.app.inject({ url: `/v1/invoices/${inv.id}/link`, headers: t.auth(u) })).json();
    const linkUrl = new URL(link.url);
    expect((await t.app.inject({ url: `${linkUrl.pathname}${linkUrl.search}` })).statusCode).toBe(200);
    expect((await t.app.inject({ url: `${linkUrl.pathname}${linkUrl.search.replace(/sig=[^&]+/, 'sig=forged')}` })).statusCode).toBe(403);
    const buyer = await t.app.inject({ method: 'PUT', url: `/v1/invoices/${inv.id}/buyer`, headers: t.auth(u), payload: { buyerType: 'individual', name: 'دیگری' } });
    expect(buyer.statusCode).toBe(409);
  });

  it('canceled payments credit nothing; unknown authority redirects with an error', async () => {
    const u = await t.createUser();
    const start = (await t.app.inject({ method: 'POST', url: '/v1/billing/checkout', headers: t.auth(u), payload: { packageId: 'creator' } })).json();
    const { location } = await payWithMock(start.redirectUrl, 'fail');
    expect(new URL(location).searchParams.get('status')).toBe('canceled');
    expect((await t.app.inject({ url: '/v1/wallet', headers: t.auth(u) })).json().balance).toBe(10);
    const unknown = await t.app.inject({ url: '/v1/payments/callback?Authority=MOCKUNKNOWN&Status=OK' });
    expect(unknown.statusCode).toBe(302);
    expect(new URL(unknown.headers.location as string).searchParams.get('code')).toBe('NOT_FOUND');
    const unknownJson = await t.app.inject({ url: '/v1/payments/callback?Authority=MOCKUNKNOWN&Status=OK&format=json' });
    expect(unknownJson.statusCode).toBe(404);
    const missing = await t.app.inject({ method: 'POST', url: '/v1/wallet/purchase', headers: t.auth(u), payload: { packageId: 'nope' } });
    expect(missing.statusCode).toBe(404);
  });
});

describe('plans and subscriptions', () => {
  it('lists plans, subscribes via verify, exposes entitlements and allows cancel/resume', async () => {
    const plans = (await t.app.inject({ url: '/v1/plans' })).json().items;
    expect(plans.map((p: { id: string }) => p.id)).toEqual(['free', 'pro', 'business']);
    expect(plans[1]).toMatchObject({ nameFa: 'حرفه‌ای', priceRial: { monthly: 2_990_000 } });

    const u = await t.createUser();
    const before = (await t.app.inject({ url: '/v1/billing/entitlements', headers: t.auth(u) })).json();
    expect(before).toMatchObject({ plan: 'free', priority: 'normal', renderQuota: { limitSec: 1800, usedSec: 0 } });
    expect(before.entitlements.watermark).toBe(true);

    const start = await t.app.inject({ method: 'POST', url: '/v1/plans/subscribe', headers: t.auth(u), payload: { planId: 'pro', period: 'monthly' } });
    expect(start.statusCode).toBe(200);
    expect(start.json().amountRial).toBe(3_289_000);
    const authority = new URL(start.json().redirectUrl).searchParams.get('authority')!;
    const verified = await t.app.inject({ method: 'POST', url: '/v1/payments/verify', payload: { authority, status: 'OK' } });
    expect(verified.json()).toMatchObject({ status: 'paid', ok: true, payment: { purpose: 'subscription' } });
    const again = await t.app.inject({ method: 'POST', url: '/v1/payments/verify', payload: { authority, status: 'OK' } });
    expect(again.json().status).toBe('already_paid');

    const after = (await t.app.inject({ url: '/v1/billing/entitlements', headers: t.auth(u) })).json();
    expect(after).toMatchObject({ plan: 'pro', priority: 'high', renderQuota: { limitSec: 300 * 60 } });
    expect(after.entitlements).toMatchObject({ maxQuality: '1080p', watermark: false, premiumTemplates: true });
    const wallet = (await t.app.inject({ url: '/v1/wallet', headers: t.auth(u) })).json();
    expect(wallet.balance).toBe(200);
    expect(wallet.bySource).toEqual({ subscription_grant: 200 });

    const subs = (await t.app.inject({ url: '/v1/billing/subscriptions', headers: t.auth(u) })).json().items;
    expect(subs).toHaveLength(1);
    const cancel = await t.app.inject({ method: 'POST', url: `/v1/billing/subscriptions/${subs[0].id}/cancel`, headers: t.auth(u) });
    expect(cancel.json()).toMatchObject({ status: 'active', cancelAtPeriodEnd: true });
    const resume = await t.app.inject({ method: 'POST', url: `/v1/billing/subscriptions/${subs[0].id}/resume`, headers: t.auth(u) });
    expect(resume.json()).toMatchObject({ cancelAtPeriodEnd: false });
    const other = await t.createUser();
    expect((await t.app.inject({ method: 'POST', url: `/v1/billing/subscriptions/${subs[0].id}/cancel`, headers: t.auth(other) })).statusCode).toBe(404);
  });

  it('teams can only buy the business plan', async () => {
    const owner = await t.createUser();
    const teamId = await createTeam(owner);
    const headers = { ...t.auth(owner), 'x-team-id': teamId };
    const pro = await t.app.inject({ method: 'POST', url: '/v1/billing/subscribe', headers, payload: { planId: 'pro' } });
    expect(pro.statusCode).toBe(400);
    const biz = await t.app.inject({ method: 'POST', url: '/v1/billing/subscribe', headers, payload: { planId: 'business', period: 'yearly' } });
    expect(biz.statusCode).toBe(200);
    expect(biz.json().amountRial).toBe(108_900_000);
    await t.app.inject({ method: 'POST', url: '/v1/billing/subscribe', headers, payload: { planId: 'free' } }).then((r) => expect(r.statusCode).toBe(400));
  });

  it('serves public token pricing', async () => {
    const res = (await t.app.inject({ url: '/v1/billing/pricing' })).json();
    expect(res.pricePerTokenRial).toBeGreaterThan(0);
    expect(res.ops.find((o: { op: string }) => o.op === 'video_gen')).toMatchObject({ tokens: 40, unit: 'per_5s' });
  });
});

describe('admin billing tools', () => {
  it('updates pricing config with history and reports margins; non-admins are refused', async () => {
    const admin = await t.createUser({ role: 'admin' });
    const user = await t.createUser();
    expect((await t.app.inject({ url: '/v1/billing/admin/pricing-review', headers: t.auth(user) })).statusCode).toBe(403);
    const review = (await t.app.inject({ url: '/v1/billing/admin/pricing-review', headers: t.auth(admin) })).json();
    expect(review.ops.length).toBeGreaterThan(5);
    const put = await t.app.inject({ method: 'PUT', url: '/v1/billing/admin/pricing-config/margin', headers: t.auth(admin), payload: { value: 3 } });
    expect(put.statusCode).toBe(200);
    const bad = await t.app.inject({ method: 'PUT', url: '/v1/billing/admin/pricing-config/margin', headers: t.auth(admin), payload: { value: 'x' } });
    expect(bad.statusCode).toBe(400);
    const history = (await t.app.inject({ url: '/v1/billing/admin/pricing-history?key=margin', headers: t.auth(admin) })).json().items;
    expect(history[0]).toMatchObject({ key: 'margin', value: 3, previousValue: 2.5 });
    const margin = (await t.app.inject({ url: '/v1/billing/admin/margin', headers: t.auth(admin) })).json();
    expect(margin).toMatchObject({ target: 0.6, byType: expect.any(Array) });
    await t.app.inject({ method: 'PUT', url: '/v1/billing/admin/pricing-config/margin', headers: t.auth(admin), payload: { value: 2.5 } });
  });

  it('signs off the monthly pricing review (admin only, audited)', async () => {
    const admin = await t.createUser({ role: 'admin' });
    const user = await t.createUser();
    expect((await t.app.inject({ method: 'POST', url: '/v1/billing/admin/pricing-review/ack', headers: t.auth(user), payload: {} })).statusCode).toBe(403);
    const ack = await t.app.inject({ method: 'POST', url: '/v1/billing/admin/pricing-review/ack', headers: t.auth(admin), payload: { note: 'نرخ ارز بازار آزاد بررسی شد' } });
    expect(ack.statusCode, ack.body).toBe(200);
    expect(ack.json().review).toMatchObject({ due: false, daysSince: 0, intervalDays: 30 });
    const review = (await t.app.inject({ url: '/v1/billing/admin/pricing-review', headers: t.auth(admin) })).json();
    expect(review.review.lastReviewedAt).toBe(ack.json().review.lastReviewedAt);
    const audit = await t.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, 'admin.pricing_reviewed'));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.meta).toMatchObject({ note: 'نرخ ارز بازار آزاد بررسی شد' });
  });
});

describe('marketplace routes', () => {
  const meta = {
    kind: 'caption',
    category: 'shop',
    nameFa: 'زیرنویس جمعه سیاه',
    descriptionFa: 'زیرنویس پرانرژی برای حراج',
    tags: ['حراج'],
    premium: false,
    aspects: ['9:16', '1:1'],
    params: [],
    defaultDuration: 6,
  };

  it('submit → review → approve → buy with tokens (402 when short) → source → earnings', async () => {
    const author = await t.createUser({ name: 'طراح' });
    const admin = await t.createUser({ role: 'admin' });
    const buyer = await t.createUser();

    const bad = await t.app.inject({ method: 'POST', url: '/v1/marketplace/templates', headers: t.auth(author), payload: { slug: 'Bad Slug', meta, priceTokens: 5, sourceHtml: '<div/>' } });
    expect(bad.statusCode).toBe(400);
    const badMeta = await t.app.inject({ method: 'POST', url: '/v1/marketplace/templates', headers: t.auth(author), payload: { slug: 'bf-caption', meta: { ...meta, kind: 'nope' }, priceTokens: 5, sourceHtml: '<div/>' } });
    expect(badMeta.statusCode).toBe(400);
    const sub = await t.app.inject({ method: 'POST', url: '/v1/marketplace/templates', headers: t.auth(author), payload: { slug: 'bf-caption', meta, priceTokens: 30, sourceHtml: '<div class="x">جمعه سیاه</div>' } });
    expect(sub.statusCode).toBe(201);
    const tpl = sub.json();
    expect(tpl).toMatchObject({ status: 'review', templateId: 'mp.bf-caption', priceTokens: 30, authorSharePercent: 70 });

    expect((await t.app.inject({ url: `/v1/marketplace/templates/${tpl.id}` })).statusCode).toBe(404);
    expect((await t.app.inject({ url: '/v1/marketplace/review', headers: t.auth(author) })).statusCode).toBe(403);
    const queue = (await t.app.inject({ url: '/v1/marketplace/review', headers: t.auth(admin) })).json().items;
    expect(queue.map((x: { id: string }) => x.id)).toContain(tpl.id);
    const approved = await t.app.inject({ method: 'POST', url: `/v1/marketplace/templates/${tpl.id}/approve`, headers: t.auth(admin) });
    expect(approved.json().status).toBe('approved');

    const list = (await t.app.inject({ url: '/v1/marketplace/templates?q=حراج&category=shop' })).json();
    expect(list.items.map((x: { id: string }) => x.id)).toContain(tpl.id);
    expect(list.items[0].sourceHtml).toBeUndefined();

    expect((await t.app.inject({ url: `/v1/marketplace/templates/${tpl.id}/source`, headers: t.auth(buyer) })).statusCode).toBe(403);
    const short = await t.app.inject({ method: 'POST', url: `/v1/marketplace/templates/${tpl.id}/purchase`, headers: t.auth(buyer) });
    expect(short.statusCode).toBe(402);
    expect(short.json().error).toMatchObject({ code: 'INSUFFICIENT_TOKENS', details: { required: 30, available: 10 } });

    const wallet = await getOrCreateWallet(t.db, { type: 'user', userId: buyer.id });
    await credit(t.db, { walletId: wallet.id, amount: 25, source: 'purchase' });
    const bought = await t.app.inject({ method: 'POST', url: `/v1/marketplace/templates/${tpl.id}/purchase`, headers: t.auth(buyer) });
    expect(bought.statusCode).toBe(201);
    expect(bought.json()).toMatchObject({ priceTokens: 30, balanceAfter: 5, templateId: 'mp.bf-caption' });
    const twice = await t.app.inject({ method: 'POST', url: `/v1/marketplace/templates/${tpl.id}/purchase`, headers: t.auth(buyer) });
    expect(twice.statusCode).toBe(409);
    const src = await t.app.inject({ url: `/v1/marketplace/templates/${tpl.id}/source`, headers: t.auth(buyer) });
    expect(src.json().sourceHtml).toContain('جمعه سیاه');
    expect((await t.app.inject({ url: `/v1/marketplace/templates/${tpl.id}`, headers: t.auth(buyer) })).json().purchased).toBe(true);
    expect((await t.app.inject({ url: '/v1/marketplace/purchases', headers: t.auth(buyer) })).json().items).toHaveLength(1);

    const earnings = (await t.app.inject({ url: '/v1/marketplace/earnings', headers: t.auth(author) })).json();
    expect(earnings.summary).toMatchObject({ sales: 1, availableRial: 0 });
    expect(earnings.summary.pendingRial).toBeGreaterThan(0);
    // 30 tokens = 10 free monthly-gift + 20 purchased: the author earns 70% of the paid 20 only.
    expect(earnings.items[0]).toMatchObject({ amountTokens: 14, status: 'pending' });
    const payout = await t.app.inject({ method: 'POST', url: '/v1/marketplace/payouts', headers: t.auth(author), payload: { iban: 'IR062960000000100324200001', accountHolder: 'طراح' } });
    expect(payout.statusCode).toBe(400);
    expect((await t.app.inject({ url: '/v1/marketplace/mine', headers: t.auth(author) })).json().items[0]).toMatchObject({ salesCount: 1, revenueTokens: 30 });
    expect((await t.app.inject({ url: '/v1/marketplace/admin/payouts', headers: t.auth(admin) })).statusCode).toBe(200);
  });

  it('rejects with a reason and lets the author resubmit', async () => {
    const author = await t.createUser();
    const admin = await t.createUser({ role: 'admin' });
    const tpl = (await t.app.inject({ method: 'POST', url: '/v1/marketplace/templates', headers: t.auth(author), payload: { slug: 'yalda-intro', meta, priceTokens: 0, sourceHtml: '<div/>' } })).json();
    const rejected = await t.app.inject({ method: 'POST', url: `/v1/marketplace/templates/${tpl.id}/reject`, headers: t.auth(admin), payload: { reason: 'کیفیت پیش‌نمایش پایین است' } });
    expect(rejected.json()).toMatchObject({ status: 'rejected', rejectionReason: 'کیفیت پیش‌نمایش پایین است' });
    const resub = await t.app.inject({ method: 'PUT', url: `/v1/marketplace/templates/${tpl.id}`, headers: t.auth(author), payload: { priceTokens: 3 } });
    expect(resub.json()).toMatchObject({ status: 'review', priceTokens: 3, rejectionReason: null });
    const stranger = await t.createUser();
    expect((await t.app.inject({ method: 'PUT', url: `/v1/marketplace/templates/${tpl.id}`, headers: t.auth(stranger), payload: { priceTokens: 1 } })).statusCode).toBe(404);
    const archived = await t.app.inject({ method: 'DELETE', url: `/v1/marketplace/templates/${tpl.id}`, headers: t.auth(author) });
    expect(archived.json().status).toBe('archived');
  });
});
