import { createServer, type IncomingMessage } from 'node:http';
import { lookup } from 'node:dns/promises';
import type { AddressInfo } from 'node:net';
import { hostname } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@tadvingari/db';
import {
  assertCallbackUrl,
  deliverWebhook,
  isPrivateAddress,
  prepareRenderWebhook,
  signWebhook,
  verifyWebhookSignature,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  webhookSecretFor,
  WebhookUrlError,
} from '../src/lib/webhooks';
import { createTestApp, type TestApp, type TestUser } from './helpers';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp('apikeys_public', { env: { PUBLIC_BASE_URL: 'http://api.test' } });
});
afterAll(async () => {
  await t?.close();
});

async function businessTeam(owner: TestUser, plan: 'free' | 'business' = 'business'): Promise<string> {
  const res = await t.app.inject({ method: 'POST', url: '/v1/teams', headers: t.auth(owner), payload: { name: 'آژانس دیجیتال' } });
  expect(res.statusCode).toBe(201);
  const id = res.json().team.id as string;
  await t.db.update(schema.teams).set({ plan }).where(eq(schema.teams.id, id));
  return id;
}

async function createKey(owner: TestUser, teamId: string, body: Record<string, unknown> = { name: 'سرور فروشگاه' }) {
  const res = await t.app.inject({ method: 'POST', url: '/v1/apikeys', headers: { ...t.auth(owner), 'x-team-id': teamId }, payload: body });
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as { apiKey: { id: string; prefix: string; scopes: string[] }; key: string; webhookSecret: string };
}

const renderBody = { templateId: 'motion.title', params: { title: 'حراج بزرگ', textColor: '#FF0000' }, aspect: '9:16', quality: '1080p' };

describe('api keys', () => {
  it('lists the scopes publicly', async () => {
    const res = await t.app.inject({ url: '/v1/apikeys/scopes' });
    expect(res.json().items.map((s: { scope: string }) => s.scope)).toEqual(['render', 'templates:read', 'assets:write', 'jobs:read']);
  });

  it('requires a team context, team admin role and the business plan', async () => {
    const owner = await t.createUser();
    const noTeam = await t.app.inject({ method: 'POST', url: '/v1/apikeys', headers: t.auth(owner), payload: { name: 'کلید' } });
    expect(noTeam.statusCode).toBe(400);

    const freeTeam = await businessTeam(owner, 'free');
    const free = await t.app.inject({ method: 'POST', url: '/v1/apikeys', headers: { ...t.auth(owner), 'x-team-id': freeTeam }, payload: { name: 'کلید' } });
    expect(free.statusCode).toBe(403);
    expect(free.json().error.code).toBe('PLAN_REQUIRED');

    const teamId = await businessTeam(owner);
    const editor = await t.createUser();
    await t.db.insert(schema.teamMembers).values({ teamId, userId: editor.id, role: 'editor' });
    const denied = await t.app.inject({ method: 'POST', url: '/v1/apikeys', headers: { ...t.auth(editor), 'x-team-id': teamId }, payload: { name: 'کلید' } });
    expect(denied.statusCode).toBe(403);
    const outsider = await t.createUser();
    expect((await t.app.inject({ url: '/v1/apikeys', headers: { ...t.auth(outsider), 'x-team-id': teamId } })).statusCode).toBe(403);
  });

  it('shows the key once, stores only hash + prefix, lists and revokes', async () => {
    const owner = await t.createUser();
    const teamId = await businessTeam(owner);
    const created = await createKey(owner, teamId);
    expect(created.key.startsWith(created.apiKey.prefix)).toBe(true);
    expect(created.apiKey.scopes).toEqual(['render', 'templates:read', 'jobs:read']);
    expect(created.webhookSecret).toBe(webhookSecretFor(t.env.JWT_SECRET, created.apiKey.id));
    const [row] = await t.db.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, created.apiKey.id));
    expect(row!.keyHash).not.toContain(created.key);
    expect(JSON.stringify(row)).not.toContain(created.key);

    const headers = { ...t.auth(owner), 'x-team-id': teamId };
    const list = await t.app.inject({ url: '/v1/apikeys', headers });
    expect(list.json().items).toHaveLength(1);
    expect(JSON.stringify(list.json())).not.toContain(created.key);
    expect((await t.app.inject({ url: `/v1/apikeys/${created.apiKey.id}/webhook-secret`, headers })).json().webhookSecret).toBe(created.webhookSecret);

    // Works, records last use.
    expect((await t.app.inject({ url: '/v1/public/templates', headers: { 'x-api-key': created.key } })).statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    const [used] = await t.db.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, created.apiKey.id));
    expect(used!.lastUsedAt).not.toBeNull();

    expect((await t.app.inject({ method: 'DELETE', url: `/v1/apikeys/${created.apiKey.id}`, headers })).statusCode).toBe(200);
    expect((await t.app.inject({ url: '/v1/apikeys', headers })).json().items).toHaveLength(0);
    expect((await t.app.inject({ url: '/v1/apikeys?includeRevoked=true', headers })).json().items).toHaveLength(1);
    const revoked = await t.app.inject({ url: '/v1/public/templates', headers: { 'x-api-key': created.key } });
    expect(revoked.statusCode).toBe(401);
    expect(revoked.json().error.code).toBe('API_KEY_INVALID');
  });
});

describe('public render API', () => {
  let owner: TestUser;
  let teamId: string;
  let key: string;
  let keyId: string;

  beforeAll(async () => {
    owner = await t.createUser();
    teamId = await businessTeam(owner);
    const k = await createKey(owner, teamId, { name: 'API', scopes: ['render', 'templates:read', 'jobs:read'] });
    key = k.key;
    keyId = k.apiKey.id;
  });

  it('rejects missing/invalid keys and missing scopes', async () => {
    expect((await t.app.inject({ url: '/v1/public/templates' })).statusCode).toBe(401);
    expect((await t.app.inject({ url: '/v1/public/templates', headers: { 'x-api-key': 'tdv_live_nope' } })).statusCode).toBe(401);
    const limited = await createKey(owner, teamId, { name: 'فقط قالب', scopes: ['templates:read'] });
    expect((await t.app.inject({ url: '/v1/public/templates', headers: { 'x-api-key': limited.key } })).statusCode).toBe(200);
    const res = await t.app.inject({ method: 'POST', url: '/v1/public/renders', headers: { 'x-api-key': limited.key }, payload: renderBody });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.details.requiredScope).toBe('render');
    // Expired keys.
    const exp = await createKey(owner, teamId, { name: 'کوتاه', expiresInDays: 1 });
    await t.db.update(schema.apiKeys).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.apiKeys.id, exp.apiKey.id));
    expect((await t.app.inject({ url: '/v1/public/templates', headers: { 'x-api-key': exp.key } })).statusCode).toBe(401);
  });

  it('lists public templates with their params', async () => {
    const res = await t.app.inject({ url: '/v1/public/templates?aspect=9:16', headers: { 'x-api-key': key } });
    expect(res.statusCode).toBe(200);
    const tpl = res.json().items.find((x: { id: string }) => x.id === 'motion.title');
    expect(tpl).toBeTruthy();
    expect(tpl.params.map((p: { key: string }) => p.key)).toContain('title');
  });

  it('creates a project + render job from a template and reports status', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/v1/public/renders',
      headers: { 'x-api-key': key },
      payload: { ...renderBody, callbackUrl: 'http://127.0.0.1:9/hook', externalId: 'order-42' },
    });
    expect(res.statusCode, res.body).toBe(202);
    const body = res.json();
    expect(body).toMatchObject({ status: 'queued', templateId: 'motion.title', externalId: 'order-42', quality: '1080p', output: null });
    expect(res.headers.location).toBe(`/v1/public/renders/${body.id}`);
    expect(body.statusUrl).toBe(`http://api.test/v1/public/renders/${body.id}`);

    const [job] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, body.id));
    expect(job).toMatchObject({ type: 'render', teamId, apiKeyId: keyId, status: 'queued' });
    expect(job!.input).toMatchObject({ webhookUrl: 'http://127.0.0.1:9/hook', templateId: 'motion.title', quality: '1080p' });
    const [project] = await t.db.select().from(schema.projects).where(eq(schema.projects.id, job!.projectId!));
    expect(project).toMatchObject({ teamId, ownerType: 'team' });
    expect(project!.currentVersionId).toBe((job!.input as { versionId: string }).versionId);

    const status = await t.app.inject({ url: `/v1/public/renders/${body.id}`, headers: { 'x-api-key': key } });
    expect(status.json()).toMatchObject({ id: body.id, status: 'queued', output: null });

    // Worker finishes it → signed download URL.
    const [asset] = await t.db
      .insert(schema.assets)
      .values({ ownerType: 'team', teamId, userId: owner.id, kind: 'video', status: 'ready', source: 'render', storageKey: `renders/${body.id}.mp4`, filename: 'out.mp4', mime: 'video/mp4', sizeBytes: 1000 })
      .returning();
    await t.db
      .update(schema.jobs)
      .set({ status: 'succeeded', progress: 100, finishedAt: new Date(), output: { assetId: asset!.id, durationSec: 5, width: 1080, height: 1920, quality: '1080p', watermark: false, renderMs: 900 } })
      .where(eq(schema.jobs.id, body.id));
    const done = (await t.app.inject({ url: `/v1/public/renders/${body.id}`, headers: { 'x-api-key': key } })).json();
    expect(done.status).toBe('succeeded');
    expect(done.output).toMatchObject({ durationSec: 5, width: 1080, height: 1920, quality: '1080p' });
    expect(decodeURIComponent(done.output.downloadUrl)).toContain(`renders/${body.id}.mp4`);

    const list = await t.app.inject({ url: '/v1/public/renders?limit=10', headers: { 'x-api-key': key } });
    expect(list.json().items.map((x: { id: string }) => x.id)).toContain(body.id);
  });

  it('is idempotent with Idempotency-Key', async () => {
    const headers = { 'x-api-key': key, 'idempotency-key': 'order-123-render' };
    const a = await t.app.inject({ method: 'POST', url: '/v1/public/renders', headers, payload: renderBody });
    expect(a.statusCode).toBe(202);
    const b = await t.app.inject({ method: 'POST', url: '/v1/public/renders', headers, payload: renderBody });
    expect(b.statusCode).toBe(200);
    expect(b.headers['idempotent-replayed']).toBe('true');
    expect(b.json().id).toBe(a.json().id);
  });

  it('validates template, aspect, params and callback URL', async () => {
    const post = (payload: unknown) => t.app.inject({ method: 'POST', url: '/v1/public/renders', headers: { 'x-api-key': key }, payload: payload as object });
    expect((await post({ ...renderBody, templateId: 'motion.nope' })).statusCode).toBe(404);
    const badParam = await post({ ...renderBody, params: { textColor: 'red' } });
    expect(badParam.statusCode).toBe(400);
    expect(JSON.stringify(badParam.json().error.details)).toContain('textColor');
    expect((await post({ ...renderBody, callbackUrl: 'ftp://example.com/x' })).statusCode).toBe(400);
    expect((await post({ ...renderBody, quality: '4k' })).statusCode).toBe(400);
  });

  it('keeps other teams out of a job', async () => {
    const other = await t.createUser();
    const otherTeam = await businessTeam(other);
    const otherKey = await createKey(other, otherTeam);
    const mine = (await t.app.inject({ method: 'POST', url: '/v1/public/renders', headers: { 'x-api-key': key }, payload: renderBody })).json();
    expect((await t.app.inject({ url: `/v1/public/renders/${mine.id}`, headers: { 'x-api-key': otherKey.key } })).statusCode).toBe(404);
  });

  it('refuses keys whose team lost the business plan', async () => {
    const o = await t.createUser();
    const team = await businessTeam(o);
    const k = await createKey(o, team);
    await t.db.update(schema.teams).set({ plan: 'free' }).where(eq(schema.teams.id, team));
    const res = await t.app.inject({ method: 'POST', url: '/v1/public/renders', headers: { 'x-api-key': k.key }, payload: renderBody });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('PLAN_REQUIRED');
  });

  it('rate limits per key, not per IP', async () => {
    const o = await t.createUser();
    const team = await businessTeam(o);
    const a = await createKey(o, team, { name: 'کلید الف' });
    const b = await createKey(o, team, { name: 'کلید ب' });
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) codes.push((await t.app.inject({ method: 'POST', url: '/v1/public/renders', headers: { 'x-api-key': a.key }, payload: {} })).statusCode);
    expect(codes.slice(0, 30).every((c) => c === 400)).toBe(true);
    expect(codes[30]).toBe(429);
    expect((await t.app.inject({ method: 'POST', url: '/v1/public/renders', headers: { 'x-api-key': b.key }, payload: {} })).statusCode).toBe(400);
  });
});

describe('webhook signing & delivery', () => {
  const secret = webhookSecretFor('master-secret-for-tests-0123456789', 'key-1');

  it('signs and verifies (HMAC-SHA256 over "t.body") with replay tolerance', () => {
    const body = JSON.stringify({ hello: 'دنیا' });
    const header = signWebhook(secret, body, 1_700_000_000);
    expect(header).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(secret, body, header, { nowSec: 1_700_000_100 })).toMatchObject({ ok: true });
    expect(verifyWebhookSignature(secret, `${body} `, header, { nowSec: 1_700_000_100 })).toMatchObject({ ok: false, reason: 'mismatch' });
    expect(verifyWebhookSignature('whsec_other', body, header, { nowSec: 1_700_000_100 })).toMatchObject({ ok: false, reason: 'mismatch' });
    expect(verifyWebhookSignature(secret, body, header, { nowSec: 1_700_001_000 })).toMatchObject({ ok: false, reason: 'expired' });
    expect(verifyWebhookSignature(secret, body, 'garbage', { nowSec: 1_700_000_100 })).toMatchObject({ ok: false, reason: 'malformed' });
  });

  it('blocks non-https and private callback URLs in strict mode', () => {
    expect(() => assertCallbackUrl('http://example.com/x')).toThrow(WebhookUrlError);
    expect(() => assertCallbackUrl('https://127.0.0.1/x')).toThrow(WebhookUrlError);
    expect(() => assertCallbackUrl('https://[::1]/x')).toThrow(WebhookUrlError);
    expect(() => assertCallbackUrl('https://localhost/x')).toThrow(WebhookUrlError);
    expect(assertCallbackUrl('https://hooks.example.com/x').hostname).toBe('hooks.example.com');
    expect(isPrivateAddress('10.0.0.1')).toBe(true);
    expect(isPrivateAddress('192.168.1.1')).toBe(true);
    expect(isPrivateAddress('169.254.169.254')).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
  });

  it('blocks IPv4-mapped / -compatible IPv6 literals in every spelling (SSRF)', () => {
    for (const raw of [
      'https://[::ffff:127.0.0.1]/hook', // WHATWG URL rewrites to [::ffff:7f00:1]
      'https://[::ffff:7f00:1]/hook',
      'https://[::ffff:a9fe:a9fe]/', // 169.254.169.254
      'https://[::7f00:1]/',
      'https://[::ffff:10.0.0.1]/',
      'https://[0:0:0:0:0:ffff:7f00:1]/',
    ]) {
      expect(() => assertCallbackUrl(raw), raw).toThrow(WebhookUrlError);
    }
    expect(isPrivateAddress('::ffff:7f00:1')).toBe(true);
    expect(isPrivateAddress('[::ffff:a9fe:a9fe]')).toBe(true);
    expect(isPrivateAddress('::ffff:808:808')).toBe(false); // 8.8.8.8
    expect(isPrivateAddress('2606:4700:4700::1111')).toBe(false);
    expect(isPrivateAddress('hooks.example.com')).toBe(false);
  });

  it('checks resolved addresses at connect time by default (DNS rebinding)', async () => {
    // The machine's own host name resolves to loopback here; the pre-check resolver is stubbed to
    // answer public (first DNS answer), so only a connect-time check can stop the delivery.
    const host = hostname();
    const resolved = await lookup(host).catch(() => null);
    if (!resolved || !isPrivateAddress(resolved.address)) return; // environment without a local host name
    let calls = 0;
    const server = createServer((req, res) => {
      calls += 1;
      req.resume();
      res.statusCode = 204;
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, resolved.address, r));
    try {
      const port = (server.address() as AddressInfo).port;
      const hook = prepareRenderWebhook(finishedJob(`http://${host}:${port}/hook`), 'master', null)!;
      const r = await deliverWebhook({ ...hook, allowHttp: true, attempts: 1, resolve: async () => ['93.184.215.14'], sleep: async () => undefined });
      expect(r.delivered).toBe(false);
      expect(r.attempts[0]!.status).toBeNull();
      expect(calls).toBe(0);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('refuses hosts that resolve to private addresses', async () => {
    const job = finishedJob('https://hooks.example.com/x');
    const hook = prepareRenderWebhook(job, 'master', null)!;
    await expect(deliverWebhook({ ...hook, resolve: async () => ['10.1.2.3'], fetchImpl: (() => Promise.reject(new Error('should not fetch'))) as typeof fetch })).rejects.toThrow(WebhookUrlError);
  });

  it('delivers a signed render webhook to a real local server, retrying 5xx', async () => {
    const received: { headers: IncomingMessage['headers']; body: string }[] = [];
    let calls = 0;
    const server = createServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        calls += 1;
        received.push({ headers: req.headers, body: data });
        res.statusCode = calls === 1 ? 503 : 204;
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const port = (server.address() as AddressInfo).port;
      const job = finishedJob(`http://127.0.0.1:${port}/hook`);
      const hook = prepareRenderWebhook(job, 'master', { url: 'https://cdn.example/x.mp4', expiresAt: new Date('2026-06-02T00:00:00Z') })!;
      expect(hook.event).toBe('render.succeeded');
      const result = await deliverWebhook({ ...hook, allowHttp: true, allowPrivate: true, sleep: async () => undefined });
      expect(result.delivered).toBe(true);
      expect(result.attempts.map((a) => a.status)).toEqual([503, 204]);
      const last = received[1]!;
      expect(last.headers[WEBHOOK_EVENT_HEADER]).toBe('render.succeeded');
      const verified = verifyWebhookSignature(webhookSecretFor('master', 'key-1'), last.body, last.headers[WEBHOOK_SIGNATURE_HEADER] as string);
      expect(verified.ok).toBe(true);
      const payload = JSON.parse(last.body);
      expect(payload).toMatchObject({ type: 'render.succeeded', data: { id: job.id, status: 'succeeded', output: { downloadUrl: 'https://cdn.example/x.mp4', durationSec: 5 } } });
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('stops on non-retryable 4xx and skips non-API jobs', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(null, { status: 410 });
    }) as typeof fetch;
    const hook = prepareRenderWebhook(finishedJob('https://8.8.8.8/x'), 'master', null)!;
    const r = await deliverWebhook({ ...hook, fetchImpl, sleep: async () => undefined });
    expect(r.delivered).toBe(false);
    expect(calls).toBe(1);
    expect(prepareRenderWebhook({ ...finishedJob('https://8.8.8.8/x'), apiKeyId: null }, 'master', null)).toBeNull();
    expect(prepareRenderWebhook({ ...finishedJob('https://8.8.8.8/x'), status: 'running' }, 'master', null)).toBeNull();
  });
});

function finishedJob(webhookUrl: string) {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    status: 'succeeded',
    projectId: '00000000-0000-4000-8000-000000000002',
    apiKeyId: 'key-1',
    input: { webhookUrl, templateId: 'motion.title', quality: '1080p' },
    output: { durationSec: 5, width: 1080, height: 1920, quality: '1080p' },
    error: null,
    createdAt: new Date('2026-06-01T00:00:00Z'),
    finishedAt: new Date('2026-06-01T00:01:00Z'),
  };
}
