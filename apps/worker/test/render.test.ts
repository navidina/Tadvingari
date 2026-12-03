import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyWebhookSignature, webhookSecretFor, WEBHOOK_SIGNATURE_HEADER } from '@tadvingari/api/webhooks';
import { and, eq, schema } from '@tadvingari/db';
import { enqueueJob, getQueue } from '@tadvingari/queue';
import { frameStats, grabGrayFrame, probe } from '@tadvingari/renderer';
import type { ProjectDoc } from '@tadvingari/shared';
import { startWorkers, waitForPendingHooks, type RunningWorkers } from '../src/index';
import {
  assetPath,
  assetRow,
  balanceOf,
  createHarness,
  createJob,
  createUser,
  createUserProject,
  HAS_BROWSER,
  makeVideo,
  reservationRow,
  run,
  uploadAsset,
  type Harness,
  type TestUser,
} from './helpers';

const T = { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 };
/** Watermark sits in the top-left corner (composer default) — this region is empty in our test docs. */
const WATERMARK_REGION = { x: 0.03, y: 0.015, w: 0.2, h: 0.04 };
const EMPTY_REGION = { x: 0.7, y: 0.015, w: 0.25, h: 0.04 };

let h: Harness;
let user: TestUser;
let videoId: string;

/** Black 9:16 doc: the uploaded video in the lower half + a Persian text in the centre + captions. */
function testDoc(assetId: string, duration = 2): ProjectDoc {
  return {
    schemaVersion: 1,
    aspect: '9:16',
    fps: 30,
    duration,
    background: '#000000',
    tracks: [
      {
        id: 'v',
        kind: 'video',
        clips: [{ id: 'cv', kind: 'video', assetId, start: 0, duration, mediaStart: 0, speed: 1, volume: 1, fit: 'contain', transform: { ...T, y: 70, scale: 0.6 } }],
      },
      {
        id: 't',
        kind: 'text',
        clips: [
          {
            id: 'ct',
            kind: 'text',
            text: 'تدوین‌گر',
            start: 0,
            duration,
            animation: 'none',
            transform: T,
            style: { fontFamily: 'Vazirmatn', fontSize: 96, fontWeight: 800, color: '#ffffff', align: 'center', lineHeight: 1.3 },
          },
        ],
      },
    ],
    captions: {
      styleId: 'caption.classic',
      position: 'bottom',
      fontScale: 1,
      enabled: true,
      segments: [{ id: 's1', start: 0.2, end: 1.8, words: [{ text: 'سلام', start: 0.2, end: 0.9 }, { text: 'دنیا', start: 0.9, end: 1.8 }] }],
    },
  };
}

async function eventsOf(name: string, jobId: string) {
  const rows = await h.tdb.db.select().from(schema.analyticsEvents).where(eq(schema.analyticsEvents.event, name));
  return rows.filter((r) => (r.props as { jobId?: string }).jobId === jobId);
}

beforeAll(async () => {
  h = await createHarness('wrender');
  user = await createUser(h, { tokens: 100 });
  videoId = (await uploadAsset(h, user, await makeVideo(h, 'src', 3), 'video', 'video/mp4')).id;
});

afterAll(async () => {
  await waitForPendingHooks();
  await h?.close();
});

describe.skipIf(!HAS_BROWSER)('render processor', () => {
  it('renders a free 720p export with watermark, stores the mp4 + thumbnail, records usage and the KPI event', async () => {
    const { projectId, versionId } = await createUserProject(h, user, testDoc(videoId));
    const job = await createJob(h, user, 'render', { projectId, versionId, quality: '720p', watermark: true }, { projectId });
    const res = await run(h, job.payload);
    expect(res.row.error).toBeNull();
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { assetId: string; width: number; height: number; watermark: boolean; durationSec: number; renderMs: number };
    expect(out).toMatchObject({ width: 720, height: 1280, watermark: true });
    const asset = await assetRow(h, out.assetId);
    expect(asset).toMatchObject({ kind: 'video', source: 'render', status: 'ready', mime: 'video/mp4', userId: user.id });
    expect(asset.storageKey).toContain(job.payload.jobId);
    expect(asset.thumbnailKey).toBeTruthy();
    const info = await probe(assetPath(h, asset));
    expect(info).toMatchObject({ width: 720, height: 1280, hasVideo: true });
    expect(info.durationSec).toBeGreaterThan(1.8);
    // Watermark: bright pixels in the (otherwise black) top-left corner.
    const frame = await grabGrayFrame(assetPath(h, asset), 1, { width: 360 });
    expect(frameStats(frame, WATERMARK_REGION).mean).toBeGreaterThan(frameStats(frame, EMPTY_REGION).mean + 8);
    // Usage, cost and the north-star event.
    const usage = await h.tdb.db.select().from(schema.renderUsage).where(eq(schema.renderUsage.userId, user.id));
    expect(usage.reduce((s, u) => s + Number(u.secondsUsed ?? 0), 0)).toBeGreaterThan(1.8);
    expect(res.row.tokensCharged).toBe(0);
    expect(res.row.provider).toBe('hyperframes');
    expect(Number(res.row.providerCostUsd)).toBeGreaterThan(0);
    const [e] = await eventsOf('export_completed', job.payload.jobId);
    expect(e).toBeTruthy();
    expect(e!.userId).toBe(user.id);
    expect(e!.props).toMatchObject({ projectId, quality: '720p', watermark: true, viaApi: false });
    expect(await eventsOf('video_exported', job.payload.jobId)).toHaveLength(1);
  });

  it('charges tokens for a 1080p export on the free plan and refuses one without payment', async () => {
    const { projectId, versionId } = await createUserProject(h, user, testDoc(videoId, 1));
    const denied = await createJob(h, user, 'render', { projectId, versionId, quality: '1080p', watermark: false }, { projectId, reserved: 0 });
    const r1 = await run(h, denied.payload, 3);
    expect(r1.row.status).toBe('failed');
    expect((r1.row.error as { code: string }).code).toBe('PLAN_REQUIRED');

    const before = await balanceOf(h, user.walletId);
    const paid = await createJob(h, user, 'render', { projectId, versionId, quality: '1080p', watermark: false }, { projectId, reserved: 10 });
    const r2 = await run(h, paid.payload);
    expect(r2.row.error).toBeNull();
    const out = r2.row.output as { assetId: string; width: number; height: number; watermark: boolean };
    expect(out).toMatchObject({ width: 1080, height: 1920, watermark: false });
    const r = await reservationRow(h, paid.reservationId!);
    expect(r.status).toBe('settled');
    expect(r2.row.tokensCharged).toBeGreaterThan(0);
    expect(r2.row.tokensCharged).toBeLessThanOrEqual(10);
    expect((await balanceOf(h, user.walletId)).balance).toBe(before.balance - r2.row.tokensCharged);
  });

  it('fails a render whose media is gone and refunds the reservation', async () => {
    const doc = testDoc('00000000-0000-4000-8000-000000000000', 1);
    const { projectId, versionId } = await createUserProject(h, user, doc);
    const before = await balanceOf(h, user.walletId);
    const job = await createJob(h, user, 'render', { projectId, versionId, quality: '1080p', watermark: false }, { projectId, reserved: 10 });
    const res = await run(h, job.payload, 3);
    expect(res.row.status).toBe('failed');
    expect((res.row.error as { code: string }).code).toBe('NOT_FOUND');
    expect((await reservationRow(h, job.reservationId!)).status).toBe('released');
    const after = await balanceOf(h, user.walletId);
    expect(after.balance).toBe(before.balance);
    expect(after.available).toBe(before.available);
    expect(await eventsOf('export_failed', job.payload.jobId)).toHaveLength(1);
  });

  it('cancels a running render, kills it and refunds', async () => {
    const { projectId, versionId } = await createUserProject(h, user, testDoc(videoId, 3));
    const job = await createJob(h, user, 'render', { projectId, versionId, quality: '1080p', watermark: false }, { projectId, reserved: 10 });
    const pending = run(h, job.payload);
    // Cancel as the API does once the job is running.
    for (let i = 0; i < 200; i++) {
      const [row] = await h.tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, job.payload.jobId));
      if (row!.status === 'running') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    await h.tdb.db.update(schema.jobs).set({ status: 'canceled', finishedAt: new Date() }).where(and(eq(schema.jobs.id, job.payload.jobId), eq(schema.jobs.status, 'running')));
    const res = await pending;
    expect(res.outcome).toBe('canceled');
    expect(res.row.status).toBe('canceled');
    expect((await reservationRow(h, job.reservationId!)).status).toBe('released');
    const assets = await h.tdb.db.select().from(schema.assets).where(eq(schema.assets.source, 'render'));
    expect(assets.some((a) => a.storageKey.includes(job.payload.jobId))).toBe(false);
  });

  it('delivers a signed webhook for business-API renders', async () => {
    const received: { body: string; signature: string | undefined }[] = [];
    const server: Server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString('utf8')));
      req.on('end', () => {
        received.push({ body, signature: req.headers[WEBHOOK_SIGNATURE_HEADER] as string | undefined });
        res.writeHead(200);
        res.end('ok');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const port = (server.address() as AddressInfo).port;
      const { projectId, versionId } = await createUserProject(h, user, testDoc(videoId, 1));
      const apiKeyId = '11111111-2222-4333-8444-555555555555';
      const job = await createJob(h, user, 'render', { projectId, versionId, quality: '720p', watermark: true, webhookUrl: `http://127.0.0.1:${port}/hook` }, { projectId });
      await h.tdb.db.update(schema.jobs).set({ apiKeyId }).where(eq(schema.jobs.id, job.payload.jobId));
      job.payload.apiKeyId = apiKeyId;
      const res = await run(h, job.payload);
      expect(res.row.status).toBe('succeeded');
      await waitForPendingHooks(15_000);
      expect(received).toHaveLength(1);
      const secret = webhookSecretFor(h.env.JWT_SECRET, apiKeyId);
      expect(verifyWebhookSignature(secret, received[0]!.body, received[0]!.signature).ok).toBe(true);
      const payload = JSON.parse(received[0]!.body) as { type: string; data: { id: string; status: string; output: { downloadUrl: string; width: number; height: number } | null } };
      expect(payload.type).toBe('render.succeeded');
      expect(payload.data.id).toBe(job.payload.jobId);
      expect(payload.data.output?.downloadUrl).toContain('/v1/files/');
      expect(payload.data.output).toMatchObject({ width: 720, height: 1280 });
      expect(await eventsOf('api_render', job.payload.jobId)).toHaveLength(1);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe.skipIf(!HAS_BROWSER)('BullMQ end to end', () => {
  let running: RunningWorkers | null = null;
  afterAll(async () => {
    await running?.close({ graceMs: 5000 });
    for (const q of ['render', 'ai'] as const) await getQueue(q, h.redis, { prefix: h.prefix }).obliterate({ force: true }).catch(() => undefined);
  });

  it('enqueue render → worker → watermarked 720p mp4', async () => {
    running = startWorkers(h.runtime, { queues: ['render'], concurrency: { render: 1 } });
    const { projectId, versionId } = await createUserProject(h, user, testDoc(videoId, 2));
    const job = await createJob(h, user, 'render', { projectId, versionId, quality: '720p', watermark: true }, { projectId });
    await enqueueJob(h.redis, job.payload, { prefix: h.prefix, priority: 'low' });
    let row: typeof schema.jobs.$inferSelect | undefined;
    for (let i = 0; i < 1200; i++) {
      [row] = await h.tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, job.payload.jobId));
      if (row && ['succeeded', 'failed', 'canceled'].includes(row.status)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(row?.error ?? null).toBeNull();
    expect(row!.status).toBe('succeeded');
    expect(row!.progress).toBe(100);
    const asset = await assetRow(h, (row!.output as { assetId: string }).assetId);
    const info = await probe(assetPath(h, asset));
    expect(info).toMatchObject({ width: 720, height: 1280, hasVideo: true });
    const frame = await grabGrayFrame(assetPath(h, asset), 1, { width: 360 });
    expect(frameStats(frame, WATERMARK_REGION).mean).toBeGreaterThan(frameStats(frame, EMPTY_REGION).mean + 8);
    const bull = await getQueue('render', h.redis, { prefix: h.prefix }).getJob(job.payload.jobId);
    expect(await bull?.getState()).toBe('completed');
  });
});
