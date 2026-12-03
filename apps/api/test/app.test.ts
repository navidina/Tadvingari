import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { schema } from '@tadvingari/db';
import { AppError } from '@tadvingari/shared';
import { generateApiKey, parse, ROUTE_AREAS, verifyAccessToken } from '../src/app';
import { createTestApp, type TestApp } from './helpers';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp('core', {
    setup(app) {
      app.get('/test/me', { preHandler: app.requireUser }, async (req) => ({ user: req.user }));
      app.get('/test/maybe', { preHandler: app.optionalUser }, async (req) => ({ user: req.user }));
      app.get('/test/admin', { preHandler: app.requireAdmin }, async (req) => ({ user: req.user }));
      app.get('/test/key', { preHandler: app.requireApiKey('render') }, async (req) => ({ apiKey: req.apiKey }));
      app.post('/test/validate', async (req) => parse(z.object({ title: z.string().min(2) }), req.body));
      app.get('/test/app-error', async () => {
        throw new AppError('INSUFFICIENT_TOKENS', { details: { needed: 5 } });
      });
      app.get('/test/crash', async () => {
        throw new Error('secret internal detail');
      });
      app.get('/test/limited', { config: { rateLimit: { max: 1, timeWindow: '1 minute' } } }, async () => ({ ok: true }));
    },
  });
});

afterAll(async () => {
  await t?.close();
});

describe('app', () => {
  it('serves health and every route area placeholder', async () => {
    expect((await t.app.inject({ url: '/healthz' })).json()).toEqual({ ok: true });
    expect(ROUTE_AREAS).toHaveLength(24);
    for (const area of ROUTE_AREAS) {
      const res = await t.app.inject({ url: `/v1/${area}/_health` });
      expect(res.statusCode, area).toBe(200);
      expect(res.json()).toEqual({ ok: true, area });
    }
  });

  it('readyz checks db and redis', async () => {
    const res = await t.app.inject({ url: '/readyz' });
    expect(res.json()).toEqual({ ok: true, checks: { db: true, redis: true } });
  });

  it('decorates deps', () => {
    expect(t.app.db).toBe(t.db);
    expect(t.app.storage).toBe(t.storage);
    expect(t.app.sms).toBe(t.sms);
    expect(t.app.env.NODE_ENV).toBe('test');
    expect(t.app.now()).toBeInstanceOf(Date);
  });
});

describe('error envelope', () => {
  it('404 with Persian message', async () => {
    const res = await t.app.inject({ url: '/v1/nope' });
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.messageFa).toBeTruthy();
  });

  it('validation errors list issues', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/test/validate', payload: { title: 'x' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
    expect(res.json().error.details.issues[0].path).toBe('title');
  });

  it('malformed JSON is a 400', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/test/validate', payload: '{bad', headers: { 'content-type': 'application/json' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('BAD_REQUEST');
  });

  it('AppError keeps status, code and details', async () => {
    const res = await t.app.inject({ url: '/test/app-error' });
    expect(res.statusCode).toBe(402);
    expect(res.json().error).toMatchObject({ code: 'INSUFFICIENT_TOKENS', details: { needed: 5 } });
  });

  it('unexpected errors are 500 without leaking internals', async () => {
    const res = await t.app.inject({ url: '/test/crash' });
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('INTERNAL');
    expect(res.body).not.toContain('secret internal detail');
  });

  it('rate limit uses the envelope', async () => {
    await t.app.inject({ url: '/test/limited' });
    const res = await t.app.inject({ url: '/test/limited' });
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('RATE_LIMITED');
  });
});

describe('auth decorators', () => {
  it('requireUser rejects missing/invalid/expired tokens and accepts valid ones', async () => {
    expect((await t.app.inject({ url: '/test/me' })).json().error.code).toBe('UNAUTHORIZED');
    expect((await t.app.inject({ url: '/test/me', headers: { authorization: 'Bearer nope' } })).json().error.code).toBe('TOKEN_INVALID');

    const user = await t.createUser();
    const expired = await t.tokenFor(user, { ttlSec: 60, now: new Date(Date.now() - 3600_000) });
    const exp = await t.app.inject({ url: '/test/me', headers: { authorization: `Bearer ${expired}` } });
    expect(exp.statusCode).toBe(401);
    expect(exp.json().error.code).toBe('TOKEN_EXPIRED');

    const ok = await t.app.inject({ url: '/test/me', headers: t.auth(user) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user).toMatchObject({ id: user.id, role: 'user' });

    const v = await verifyAccessToken(user.token, { secret: t.env.JWT_SECRET, issuer: t.env.JWT_ISSUER });
    expect(v.userId).toBe(user.id);
  });

  it('rejects tokens signed with another secret', async () => {
    const user = await t.createUser();
    const { signAccessToken } = await import('../src/app');
    const forged = await signAccessToken({ userId: user.id, role: 'admin' }, { secret: 'x'.repeat(40), issuer: t.env.JWT_ISSUER, ttlSec: 60 });
    const res = await t.app.inject({ url: '/test/me', headers: { authorization: `Bearer ${forged}` } });
    expect(res.json().error.code).toBe('TOKEN_INVALID');
  });

  it('optionalUser never fails', async () => {
    expect((await t.app.inject({ url: '/test/maybe' })).json()).toEqual({ user: null });
    expect((await t.app.inject({ url: '/test/maybe', headers: { authorization: 'Bearer junk' } })).json()).toEqual({ user: null });
    const user = await t.createUser();
    expect((await t.app.inject({ url: '/test/maybe', headers: t.auth(user) })).json().user.id).toBe(user.id);
  });

  it('requireAdmin needs admin claim AND admin row', async () => {
    const user = await t.createUser();
    expect((await t.app.inject({ url: '/test/admin', headers: t.auth(user) })).statusCode).toBe(403);
    // forged admin claim for a non-admin DB user
    const claim = await t.tokenFor({ id: user.id, role: 'admin' });
    expect((await t.app.inject({ url: '/test/admin', headers: { authorization: `Bearer ${claim}` } })).statusCode).toBe(403);
    const admin = await t.createUser({ role: 'admin' });
    expect((await t.app.inject({ url: '/test/admin', headers: t.auth(admin) })).statusCode).toBe(200);
  });

  it('requireApiKey checks hash, scope, revocation and expiry', async () => {
    const owner = await t.createUser();
    const [team] = await t.db.insert(schema.teams).values({ name: 'فروشگاه', ownerId: owner.id, plan: 'business' }).returning();
    const good = generateApiKey();
    const noScope = generateApiKey();
    const revoked = generateApiKey();
    const expired = generateApiKey();
    await t.db.insert(schema.apiKeys).values([
      { teamId: team!.id, name: 'good', prefix: good.prefix, keyHash: good.hash, scopes: ['render', 'jobs:read'] },
      { teamId: team!.id, name: 'noscope', prefix: noScope.prefix, keyHash: noScope.hash, scopes: ['templates:read'] },
      { teamId: team!.id, name: 'revoked', prefix: revoked.prefix, keyHash: revoked.hash, scopes: ['render'], revokedAt: new Date() },
      { teamId: team!.id, name: 'expired', prefix: expired.prefix, keyHash: expired.hash, scopes: ['render'], expiresAt: new Date(Date.now() - 1000) },
    ]);
    expect((await t.app.inject({ url: '/test/key' })).statusCode).toBe(401);
    expect((await t.app.inject({ url: '/test/key', headers: { 'x-api-key': 'tdv_bad' } })).json().error.code).toBe('API_KEY_INVALID');
    expect((await t.app.inject({ url: '/test/key', headers: { 'x-api-key': revoked.key } })).statusCode).toBe(401);
    expect((await t.app.inject({ url: '/test/key', headers: { 'x-api-key': expired.key } })).statusCode).toBe(401);
    expect((await t.app.inject({ url: '/test/key', headers: { 'x-api-key': noScope.key } })).statusCode).toBe(403);
    const ok = await t.app.inject({ url: '/test/key', headers: { 'x-api-key': good.key } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().apiKey).toMatchObject({ teamId: team!.id, scopes: ['render', 'jobs:read'] });
    expect(good.key.startsWith(good.prefix + '_')).toBe(true);
  });
});

describe('queue integration', () => {
  it('enqueue uses the app queue prefix', async () => {
    const { randomUUID } = await import('node:crypto');
    const jobId = randomUUID();
    const job = await t.app.enqueue({
      jobId,
      type: 'transcribe',
      input: { assetId: 'a', language: 'fa', applyToProject: true },
      userId: null,
      teamId: null,
      projectId: null,
      walletId: null,
      reservationId: null,
      requestedAt: new Date().toISOString(),
    });
    expect(job.id).toBe(jobId);
    expect(await t.redis.exists(`${t.queuePrefix}:ai:${jobId}`)).toBe(1);
  });
});
