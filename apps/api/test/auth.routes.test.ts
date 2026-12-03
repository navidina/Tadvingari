import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, schema } from '@tadvingari/db';
import { requestOtp, hashOtp, OTP_LIMITS } from '../src/services/otp';
import { createTestApp, type TestApp } from './helpers';

let t: TestApp;
let clock = new Date('2026-06-01T08:00:00Z');
const advance = (sec: number) => {
  clock = new Date(clock.getTime() + sec * 1000);
};

let phoneSeq = 0;
/** Unique valid Iranian mobile numbers per test. */
const phone = () => `0935${String(Date.now() % 1000).padStart(3, '0')}${String(++phoneSeq).padStart(4, '0')}`;
let ipSeq = 0;
const ip = () => `10.1.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`;

beforeAll(async () => {
  t = await createTestApp('auth', { overrides: { now: () => clock } });
});
afterAll(async () => {
  await t?.close();
});

async function requestCode(p: string, remoteAddress = ip()) {
  return t.app.inject({ method: 'POST', url: '/v1/auth/otp/request', payload: { phone: p }, remoteAddress });
}

async function login(p: string, opts: { ref?: string; referralCode?: string } = {}) {
  const r = await requestCode(p);
  expect(r.statusCode).toBe(200);
  const code = r.json().devCode as string;
  const res = await t.app.inject({
    method: 'POST',
    url: `/v1/auth/otp/verify${opts.ref ? `?ref=${opts.ref}` : ''}`,
    payload: { phone: p, code, ...(opts.referralCode ? { referralCode: opts.referralCode } : {}) },
    remoteAddress: ip(),
  });
  expect(res.statusCode, res.body).toBe(200);
  advance(61);
  return res.json() as { accessToken: string; refreshToken: string; expiresIn: number; isNewUser: boolean; user: { id: string; phone: string } };
}

describe('OTP request', () => {
  it('sends a 6-digit code (dev code exposed only for console SMS) and stores only a hash', async () => {
    const p = phone();
    const res = await requestCode(p);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ sent: true, expiresInSec: 120, resendInSec: 60 });
    expect(body.devCode).toMatch(/^\d{6}$/);
    expect(t.sms.lastCodeFor(p)).toBe(body.devCode);
    const [row] = await t.db.select().from(schema.otpCodes).where(eq(schema.otpCodes.phone, p));
    expect(row!.codeHash).toBe(hashOtp(t.env.JWT_SECRET, p, body.devCode));
    expect(row!.codeHash).not.toContain(body.devCode);
    const dev = await t.app.inject({ url: `/v1/auth/dev/last-code?phone=${p}` });
    expect(dev.json().code).toBe(body.devCode);
  });

  it('normalizes Persian digits / +98 and rejects non-mobile numbers', async () => {
    const bad = await requestCode('02188776655');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION_ERROR');
    const res = await requestCode('+98 935 ۱۲۳ ۴۵۶۷');
    expect(res.statusCode).toBe(200);
    expect(t.sms.lastCodeFor('09351234567')).toBe(res.json().devCode);
  });

  it('enforces the 60 s resend cooldown', async () => {
    const p = phone();
    expect((await requestCode(p)).statusCode).toBe(200);
    advance(30);
    const again = await requestCode(p);
    expect(again.statusCode).toBe(429);
    expect(again.json().error.code).toBe('OTP_COOLDOWN');
    expect(again.json().error.details.retryAfterSec).toBe(30);
    advance(31);
    expect((await requestCode(p)).statusCode).toBe(200);
  });

  it('limits codes per phone per hour (DB counter)', async () => {
    const p = phone();
    for (let i = 0; i < OTP_LIMITS.perPhonePerHour; i++) {
      expect((await requestCode(p)).statusCode).toBe(200);
      advance(61);
    }
    const res = await requestCode(p);
    expect(res.statusCode).toBe(429);
    expect(res.json().error).toMatchObject({ code: 'RATE_LIMITED', details: { scope: 'phone_hour' } });
    advance(3600);
    expect((await requestCode(p)).statusCode).toBe(200);
  });

  it('limits codes per IP per hour (DB counter)', async () => {
    const addr = '10.200.0.1';
    for (let i = 0; i < OTP_LIMITS.perIpPerHour; i++) await requestOtp(t.app, { phone: phone(), ip: addr, now: clock });
    await expect(requestOtp(t.app, { phone: phone(), ip: addr, now: clock })).rejects.toMatchObject({ code: 'RATE_LIMITED', details: { scope: 'ip_hour' } });
  });

  it('applies the per-IP route rate limit (10/min)', async () => {
    const addr = '10.201.0.1';
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) codes.push((await requestCode(phone(), addr)).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('OTP verify', () => {
  it('rejects wrong codes, counts attempts and locks after 5', async () => {
    const p = phone();
    const code = (await requestCode(p)).json().devCode as string;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 1; i <= 4; i++) {
      const res = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone: p, code: wrong } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toMatchObject({ code: 'OTP_INVALID', details: { attemptsLeft: 5 - i } });
    }
    const fifth = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone: p, code: wrong } });
    expect(fifth.json().error.code).toBe('OTP_TOO_MANY_ATTEMPTS');
    // Even the right code no longer works.
    const right = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone: p, code } });
    expect(right.statusCode).toBe(429);
    expect(right.json().error.code).toBe('OTP_TOO_MANY_ATTEMPTS');
  });

  it('expires codes after 2 minutes and makes them single-use', async () => {
    const p = phone();
    const code = (await requestCode(p)).json().devCode as string;
    advance(121);
    const expired = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone: p, code } });
    expect(expired.json().error.code).toBe('OTP_EXPIRED');

    const p2 = phone();
    const code2 = (await requestCode(p2)).json().devCode as string;
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone: p2, code: code2 } })).statusCode).toBe(200);
    const reuse = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone: p2, code: code2 } });
    expect(reuse.statusCode).toBe(400);
  });

  it('creates the account once: wallet with the free grant, referral code, signup event', async () => {
    const p = phone();
    const first = await login(p);
    expect(first.isNewUser).toBe(true);
    expect(first.expiresIn).toBe(900);
    expect(first.refreshToken).toMatch(/^rt_/);
    const me = await t.app.inject({ url: '/v1/users/me', headers: { authorization: `Bearer ${first.accessToken}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.phone).toBe(p);
    expect(me.json().user.referralCode).toMatch(/^[A-Z0-9]{6,}$/);
    const wallet = await t.app.inject({ url: '/v1/wallet', headers: { authorization: `Bearer ${first.accessToken}` } });
    expect(wallet.json().balance).toBe(10);
    const events = await t.db.select().from(schema.analyticsEvents).where(and(eq(schema.analyticsEvents.userId, first.user.id), eq(schema.analyticsEvents.event, 'signup')));
    expect(events).toHaveLength(1);

    const second = await login(p);
    expect(second.isNewUser).toBe(false);
    expect(second.user.id).toBe(first.user.id);
  });

  it('attributes a referral from ?ref and gives the referee the welcome bonus', async () => {
    const referrer = await login(phone());
    const me = (await t.app.inject({ url: '/v1/users/me', headers: { authorization: `Bearer ${referrer.accessToken}` } })).json();
    const referee = await login(phone(), { ref: me.user.referralCode.toLowerCase() });
    const [row] = await t.db.select().from(schema.referrals).where(eq(schema.referrals.refereeId, referee.user.id));
    expect(row).toMatchObject({ referrerId: referrer.user.id, status: 'pending' });
    const wallet = await t.app.inject({ url: '/v1/wallet', headers: { authorization: `Bearer ${referee.accessToken}` } });
    expect(wallet.json().balance).toBe(15);
    // Unknown codes never block login.
    const other = await login(phone(), { referralCode: 'NOPE-NOT-REAL' });
    expect(other.isNewUser).toBe(true);
  });

  it('refuses suspended users', async () => {
    const p = phone();
    const u = await login(p);
    await t.db.update(schema.users).set({ status: 'suspended' }).where(eq(schema.users.id, u.user.id));
    const code = (await requestCode(p)).json().devCode as string;
    const res = await t.app.inject({ method: 'POST', url: '/v1/auth/otp/verify', payload: { phone: p, code } });
    expect(res.statusCode).toBe(403);
  });
});

describe('refresh tokens & sessions', () => {
  it('rotates refresh tokens and detects reuse (whole session revoked)', async () => {
    const s = await login(phone());
    const r1 = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: s.refreshToken } });
    expect(r1.statusCode).toBe(200);
    const rotated = r1.json();
    expect(rotated.refreshToken).not.toBe(s.refreshToken);
    expect(rotated.accessToken).toBeTruthy();

    // Replaying the old token = theft signal.
    const replay = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: s.refreshToken } });
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error).toMatchObject({ code: 'TOKEN_INVALID', details: { reason: 'refresh_token_reuse' } });
    // …and the legitimate newest token is now dead too.
    const after = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: rotated.refreshToken } });
    expect(after.statusCode).toBe(401);
    const audits = await t.db.select().from(schema.auditLog).where(and(eq(schema.auditLog.action, 'auth.refresh_reuse_detected'), eq(schema.auditLog.targetId, s.user.id)));
    expect(audits).toHaveLength(1);
  });

  it('rejects unknown and expired refresh tokens', async () => {
    const unknown = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: 'rt_doesnotexistdoesnotexist' } });
    expect(unknown.statusCode).toBe(401);
    const s = await login(phone());
    advance(t.env.REFRESH_TOKEN_TTL_SEC + 10);
    const expired = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: s.refreshToken } });
    expect(expired.json().error.code).toBe('TOKEN_EXPIRED');
  });

  it('logout revokes the refresh token; logout-all and session listing', async () => {
    const p = phone();
    const a = await login(p);
    const b = await login(p);
    const headers = { authorization: `Bearer ${b.accessToken}` };
    const list = await t.app.inject({ url: '/v1/auth/sessions', headers });
    expect(list.json().items.length).toBeGreaterThanOrEqual(2);
    expect(list.json().items.filter((x: { current: boolean }) => x.current)).toHaveLength(1);

    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/logout', payload: { refreshToken: a.refreshToken } })).json()).toEqual({ ok: true });
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: a.refreshToken } })).statusCode).toBe(401);
    // Idempotent.
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/logout', payload: { refreshToken: a.refreshToken } })).statusCode).toBe(200);

    const all = await t.app.inject({ method: 'POST', url: '/v1/auth/logout-all', headers });
    expect(all.json().revoked).toBeGreaterThanOrEqual(1);
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: b.refreshToken } })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/logout-all' })).statusCode).toBe(401);
  });

  it('revokes a single session by id', async () => {
    const p = phone();
    const a = await login(p);
    const b = await login(p);
    const headers = { authorization: `Bearer ${b.accessToken}` };
    const items = (await t.app.inject({ url: '/v1/auth/sessions', headers })).json().items as { id: string; current: boolean }[];
    const other = items.find((x) => !x.current)!;
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/auth/sessions/${other.id}`, headers })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: a.refreshToken } })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/auth/sessions/${other.id}`, headers })).statusCode).toBe(404);
  });
});
