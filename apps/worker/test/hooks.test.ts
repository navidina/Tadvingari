import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyWebhookSignature, webhookSecretFor, WEBHOOK_SIGNATURE_HEADER } from '@tadvingari/api/webhooks';
import { eq, schema } from '@tadvingari/db';
import type { Env } from '@tadvingari/shared';
import { afterJob, deliverRenderWebhook, type WorkerRuntimeWithBilling } from '../src/index';
import { createHarness, createJob, createUser, type Harness, type TestUser } from './helpers';

/*
 * After-job side effects without a real render: analytics events for exports and the signed
 * render webhook (retries, SSRF switch).
 */

let h: Harness;
let user: TestUser;

beforeAll(async () => {
  h = await createHarness('whooks');
  user = await createUser(h);
});

afterAll(async () => {
  await h?.close();
});

async function eventsOf(name: string, jobId: string) {
  const rows = await h.tdb.db.select().from(schema.analyticsEvents).where(eq(schema.analyticsEvents.event, name));
  return rows.filter((r) => (r.props as { jobId?: string }).jobId === jobId);
}

/** A finished business-API render row (no output asset → webhook without a download link). */
async function finishedApiRender(webhookUrl: string): Promise<string> {
  const job = await createJob(h, user, 'render', { projectId: randomUUID(), versionId: randomUUID(), quality: '720p', watermark: true, webhookUrl });
  await h.tdb.db
    .update(schema.jobs)
    .set({ status: 'succeeded', apiKeyId: randomUUID(), output: { durationSec: 2, width: 720, height: 1280, quality: '720p', watermark: true, renderMs: 1 }, finishedAt: new Date() })
    .where(eq(schema.jobs.id, job.payload.jobId));
  return job.payload.jobId;
}

/** Local webhook receiver answering with the given status codes in order (then 200). */
async function receiver(statuses: number[]): Promise<{ url: string; hits: { body: string; signature?: string }[]; close(): Promise<void> }> {
  const hits: { body: string; signature?: string }[] = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString('utf8')));
    req.on('end', () => {
      hits.push({ body, signature: req.headers[WEBHOOK_SIGNATURE_HEADER] as string | undefined });
      res.writeHead(statuses[hits.length - 1] ?? 200);
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}/hook`, hits, close: () => new Promise<void>((r) => server.close(() => r())) };
}

describe('export analytics', () => {
  it('records video_exported (north star) and export_completed for a succeeded render', async () => {
    const job = await createJob(h, user, 'render', { projectId: randomUUID(), versionId: randomUUID(), quality: '720p', watermark: true });
    await afterJob(h.runtime, { payload: job.payload, status: 'succeeded', output: { assetId: randomUUID(), durationSec: 3, quality: '720p', watermark: true, renderMs: 10 } });
    const [exported] = await eventsOf('video_exported', job.payload.jobId);
    expect(exported).toBeTruthy();
    expect(exported!.userId).toBe(user.id);
    expect(exported!.props).toMatchObject({ quality: '720p', watermark: true, durationSec: 3, viaApi: false });
    expect(await eventsOf('export_completed', job.payload.jobId)).toHaveLength(1);
  });

  it('records no video_exported for a failed render', async () => {
    const job = await createJob(h, user, 'render', { projectId: randomUUID(), versionId: randomUUID(), quality: '720p', watermark: true });
    await afterJob(h.runtime, { payload: job.payload, status: 'failed', error: { code: 'RENDER_FAILED', message: 'x', messageFa: 'x' } });
    expect(await eventsOf('video_exported', job.payload.jobId)).toHaveLength(0);
    expect(await eventsOf('export_failed', job.payload.jobId)).toHaveLength(1);
  });
});

describe('render webhooks', () => {
  it('retries a failing receiver and delivers the signed render.succeeded event', async () => {
    const r = await receiver([503, 500]);
    try {
      const jobId = await finishedApiRender(r.url);
      expect(await deliverRenderWebhook(h.runtime, jobId, { attempts: 4, backoffMs: () => 10 })).toBe(true);
      expect(r.hits).toHaveLength(3);
      const [row] = await h.tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
      const secret = webhookSecretFor(h.env.JWT_SECRET, row!.apiKeyId!);
      expect(verifyWebhookSignature(secret, r.hits[2]!.body, r.hits[2]!.signature).ok).toBe(true);
      expect(JSON.parse(r.hits[2]!.body)).toMatchObject({ type: 'render.succeeded', data: { id: jobId, status: 'succeeded' } });
    } finally {
      await r.close();
    }
  });

  it('gives up after the last attempt', async () => {
    const r = await receiver([500, 500, 500]);
    try {
      const jobId = await finishedApiRender(r.url);
      expect(await deliverRenderWebhook(h.runtime, jobId, { attempts: 2, backoffMs: () => 10 })).toBe(false);
      expect(r.hits).toHaveLength(2);
    } finally {
      await r.close();
    }
  });

  it('refuses private callback hosts unless ALLOW_PRIVATE_FETCH is set (independent of NODE_ENV)', async () => {
    const r = await receiver([]);
    try {
      const jobId = await finishedApiRender(r.url);
      for (const nodeEnv of ['development', 'test']) {
        const env: Env = { ...h.env, NODE_ENV: nodeEnv as Env['NODE_ENV'], ALLOW_PRIVATE_FETCH: false };
        const strict = Object.assign(Object.create(h.runtime) as WorkerRuntimeWithBilling, { env });
        await expect(deliverRenderWebhook(strict, jobId, { attempts: 1 })).rejects.toThrow(/not public/);
      }
      expect(r.hits).toHaveLength(0);
      expect(await deliverRenderWebhook(h.runtime, jobId, { attempts: 1 })).toBe(true);
      expect(r.hits).toHaveLength(1);
    } finally {
      await r.close();
    }
  });
});
