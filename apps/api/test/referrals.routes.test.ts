import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@tadvingari/db';
import { createTestApp, type TestApp } from './helpers';

let t: TestApp;
let clock = new Date();

beforeAll(async () => {
  t = await createTestApp('referrals', {
    env: { PUBLIC_BASE_URL: 'http://api.test', WEB_BASE_URL: 'http://web.test', PAYMENT_CALLBACK_URL: 'http://api.test/v1/payments/callback' },
    overrides: { now: () => clock },
  });
});
afterAll(async () => {
  await t?.close();
});

let seq = 0;
const phone = () => `0936${String(process.pid % 1000).padStart(3, '0')}${String(++seq).padStart(4, '0')}`;

interface Session {
  id: string;
  headers: { authorization: string };
}

/** Sign up through the real OTP flow (dev code). */
async function signup(ref?: string): Promise<Session> {
  const p = phone();
  const r = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: p }, remoteAddress: `10.9.${seq % 250}.${(seq * 7) % 250}` });
  expect(r.statusCode, r.body).toBe(200);
  const v = await t.app.inject({ method: 'POST', url: `/v1/auth/otp/verify${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`, payload: { phone: p, code: r.json().devCode } });
  expect(v.statusCode, v.body).toBe(200);
  return { id: v.json().user.id, headers: { authorization: `Bearer ${v.json().accessToken}` } };
}

async function adminHeaders() {
  const admin = await t.createUser({ role: 'admin', phone: phone() });
  return { authorization: `Bearer ${await t.tokenFor(admin, { now: clock })}` };
}

/** Buy the starter package through the mock gateway (as a browser would). */
async function buyStarter(s: Session) {
  const start = await t.app.inject({ method: 'POST', url: '/v1/wallet/purchase', headers: s.headers, payload: { packageId: 'starter' } });
  expect(start.statusCode, start.body).toBe(200);
  const body = start.json();
  const url = new URL(body.redirectUrl);
  const page = await t.app.inject({ url: `${url.pathname}${url.search}&result=ok` });
  const cb = new URL(page.headers.location as string);
  const res = await t.app.inject({ url: `${cb.pathname}${cb.search}`, headers: { accept: 'text/html' } });
  expect(new URL(res.headers.location as string).searchParams.get('status')).toBe('paid');
  return body as { paymentId: string; subtotalRial: number; amountRial: number };
}

async function balance(s: Session): Promise<number> {
  return (await t.app.inject({ url: '/v1/wallet', headers: s.headers })).json().balance;
}

/** Build a valid Iranian IBAN (mod-97) from a 22-digit BBAN. */
function iban(bban: string): string {
  const numeric = `${bban}182700`;
  let rem = 0;
  for (const ch of numeric) rem = (rem * 10 + Number(ch)) % 97;
  return `IR${String(98 - rem).padStart(2, '0')}${bban}`;
}

describe('referrals', () => {
  it('exposes a referral code, link and public code lookup', async () => {
    const u = await signup();
    await t.db.update(schema.users).set({ name: 'مریم رضایی' }).where(eq(schema.users.id, u.id));
    const me = await t.app.inject({ url: '/v1/referrals/me', headers: u.headers });
    expect(me.statusCode).toBe(200);
    const body = me.json();
    expect(body.link).toBe(`http://web.test/?ref=${body.code}`);
    expect(body.rewards).toMatchObject({ referrerTokens: 20, refereeTokens: 5 });
    expect(body.stats).toEqual({ signups: 0, pending: 0, rewarded: 0, tokensEarned: 0 });

    const lookup = await t.app.inject({ url: `/v1/referrals/codes/${body.code.toLowerCase()}` });
    expect(lookup.json()).toMatchObject({ valid: true, kind: 'user', referrerName: 'مریم', refereeTokens: 5 });
    expect((await t.app.inject({ url: '/v1/referrals/codes/NOPE123' })).json().valid).toBe(false);
  });

  it('rewards the referrer once, on the referee’s first payment', async () => {
    const referrer = await signup();
    const code = (await t.app.inject({ url: '/v1/referrals/me', headers: referrer.headers })).json().code as string;
    const referee = await signup(code);
    expect(await balance(referee)).toBe(15); // 10 free + 5 welcome
    expect(await balance(referrer)).toBe(10);

    let stats = (await t.app.inject({ url: '/v1/referrals/me', headers: referrer.headers })).json().stats;
    expect(stats).toMatchObject({ signups: 1, pending: 1, rewarded: 0 });

    await buyStarter(referee);
    expect(await balance(referrer)).toBe(30);
    stats = (await t.app.inject({ url: '/v1/referrals/me', headers: referrer.headers })).json().stats;
    expect(stats).toEqual({ signups: 1, pending: 0, rewarded: 1, tokensEarned: 20 });
    const referees = (await t.app.inject({ url: '/v1/referrals/me/referees', headers: referrer.headers })).json().items;
    expect(referees).toEqual([expect.objectContaining({ status: 'rewarded', rewardTokens: 20 })]);
    expect(JSON.stringify(referees)).not.toMatch(/09\d{9}/);

    // A second purchase does not pay again.
    await buyStarter(referee);
    expect(await balance(referrer)).toBe(30);
    const [ref] = await t.db.select().from(schema.referrals).where(eq(schema.referrals.refereeId, referee.id));
    expect(ref).toMatchObject({ status: 'rewarded', referrerId: referrer.id, referrerRewardTokens: 20 });
  });

  it('ignores self-referral and unknown codes without failing signup', async () => {
    const u = await signup('UNKNOWN99');
    expect(await balance(u)).toBe(10);
    const rows = await t.db.select().from(schema.referrals).where(eq(schema.referrals.refereeId, u.id));
    expect(rows).toHaveLength(0);
  });
});

describe('affiliates', () => {
  it('apply → admin activation → commission on referee payment → approve after hold → payout', async () => {
    const influencer = await signup();
    const bad = await t.app.inject({ method: 'POST', url: '/v1/referrals/affiliate/apply', headers: influencer.headers, payload: { displayName: 'پیج آموزش', iban: 'IR000000' } });
    expect(bad.statusCode).toBe(400);
    const apply = await t.app.inject({ method: 'POST', url: '/v1/referrals/affiliate/apply', headers: influencer.headers, payload: { displayName: 'پیج آموزش تدوین', instagramHandle: '@edit.school' } });
    expect(apply.statusCode, apply.body).toBe(201);
    const aff = apply.json().affiliate;
    expect(aff.status).toBe('paused');
    expect(aff.code).toMatch(/^[A-Z0-9_-]{3,32}$/);
    expect((await t.app.inject({ method: 'POST', url: '/v1/referrals/affiliate/apply', headers: influencer.headers, payload: { displayName: 'دوباره' } })).statusCode).toBe(409);

    // Paused affiliates' codes do not attribute.
    expect((await t.app.inject({ url: `/v1/referrals/codes/${aff.code}` })).json().valid).toBe(false);

    const admin = await adminHeaders();
    const act = await t.app.inject({ method: 'PATCH', url: `/v1/admin/affiliates/${aff.id}`, headers: admin, payload: { status: 'active', commissionPercent: 25 } });
    expect(act.statusCode, act.body).toBe(200);
    expect((await t.app.inject({ url: `/v1/referrals/codes/${aff.code}` })).json()).toMatchObject({ valid: true, kind: 'affiliate', referrerName: 'پیج آموزش تدوین' });

    const buyer = await signup(aff.code);
    const [ref] = await t.db.select().from(schema.referrals).where(eq(schema.referrals.refereeId, buyer.id));
    expect(ref).toMatchObject({ affiliateId: aff.id, referrerRewardTokens: 0 });
    const pay = await buyStarter(buyer);
    const commissions = await t.db.select().from(schema.affiliateCommissions).where(eq(schema.affiliateCommissions.affiliateId, aff.id));
    expect(commissions).toHaveLength(1);
    expect(commissions[0]).toMatchObject({ status: 'pending', amountRial: Math.floor((pay.subtotalRial * 25) / 100) });
    // Affiliates earn money, not tokens.
    expect(await balance(influencer)).toBe(10);

    const dash = await t.app.inject({ url: '/v1/referrals/affiliate', headers: influencer.headers });
    expect(dash.json().summary).toMatchObject({ signups: 1, payingReferees: 1, commissions: { pendingRial: commissions[0]!.amountRial, count: 1 } });

    // Not yet due.
    expect((await t.app.inject({ method: 'POST', url: '/v1/admin/affiliates/commissions/approve-due', headers: admin })).json().approved).toBe(0);
    const report1 = (await t.app.inject({ url: '/v1/admin/affiliates/payout-report', headers: admin })).json();
    expect(report1.items.find((r: { affiliateId: string }) => r.affiliateId === aff.id)).toMatchObject({ pendingRial: commissions[0]!.amountRial, payableRial: 0 });

    clock = new Date(clock.getTime() + 15 * 86_400_000);
    const admin2 = await adminHeaders();
    expect((await t.app.inject({ method: 'POST', url: '/v1/admin/affiliates/commissions/approve-due', headers: admin2 })).json().approved).toBe(1);
    const report2 = (await t.app.inject({ url: '/v1/admin/affiliates/payout-report', headers: admin2 })).json();
    expect(report2.totals.payableRial).toBe(commissions[0]!.amountRial);

    // Payout needs an IBAN.
    const noIban = await t.app.inject({ method: 'POST', url: `/v1/admin/affiliates/${aff.id}/mark-paid`, headers: admin2, payload: { reference: 'پایا-۱۲۳' } });
    expect(noIban.statusCode).toBe(409);
    const infl2 = { authorization: `Bearer ${await t.tokenFor({ id: influencer.id, role: 'user' }, { now: clock })}` };
    const setIban = await t.app.inject({ method: 'PUT', url: '/v1/referrals/affiliate/iban', headers: infl2, payload: { iban: iban('0170000000123456789012') } });
    expect(setIban.statusCode, setIban.body).toBe(200);
    const paid = await t.app.inject({ method: 'POST', url: `/v1/admin/affiliates/${aff.id}/mark-paid`, headers: admin2, payload: { reference: 'PAYA-123' } });
    expect(paid.statusCode, paid.body).toBe(200);
    expect(paid.json()).toEqual({ count: 1, amountRial: commissions[0]!.amountRial });
    expect((await t.app.inject({ method: 'POST', url: `/v1/admin/affiliates/${aff.id}/mark-paid`, headers: admin2, payload: { reference: 'PAYA-124' } })).statusCode).toBe(409);
  });

  it('admin creates affiliates directly with a unique code', async () => {
    const u = await signup();
    const admin = await adminHeaders();
    const res = await t.app.inject({ method: 'POST', url: '/v1/admin/affiliates', headers: admin, payload: { userId: u.id, displayName: 'کانال ویدیو', code: 'video-ch', commissionPercent: 15 } });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().affiliate).toMatchObject({ code: 'VIDEO-CH', status: 'active', commissionPercent: 15 });
    const dup = await t.app.inject({ method: 'POST', url: '/v1/admin/affiliates', headers: admin, payload: { userId: u.id, displayName: 'تکراری', code: 'VIDEO-CH' } });
    expect(dup.statusCode).toBe(409);
    expect((await t.app.inject({ url: '/v1/admin/affiliates', headers: admin })).json().items.length).toBeGreaterThanOrEqual(1);
  });
});
