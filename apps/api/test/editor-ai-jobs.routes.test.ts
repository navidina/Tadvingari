import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, sql } from '@tadvingari/db';
import { PRIORITY, publishProgress } from '@tadvingari/queue';
import { confirmJob } from '../src/services/editor/jobs';
import { sseConfig } from '../src/services/editor/sse';
import { createEditorTestApp, testVideo, type EditorTestApp, type EditorUser } from './editor-helpers';

/*
 * AI endpoints (token estimate / reserve / 402), job lifecycle (cancel, confirm) and the SSE
 * progress stream.
 */

let t: EditorTestApp;
let user: EditorUser;
let videoId: string;

beforeAll(async () => {
  t = await createEditorTestApp('aijobs');
  user = await t.createUser();
  const video = await testVideo(3, 180, 320);
  const up = await t.uploadFile(user, { data: video, filename: 'talk.mp4', mime: 'video/mp4', kind: 'video' });
  expect(up.statusCode).toBe(200);
  videoId = up.json().asset.id;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

async function available(u: EditorUser): Promise<number> {
  const res = await t.app.inject({ method: 'GET', url: '/v1/ai/estimate?op=transcribe&seconds=60', headers: u.headers });
  expect(res.statusCode).toBe(200);
  return res.json().available as number;
}

describe('ai ops', () => {
  it('lists ops with Persian labels', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/v1/ai/ops' });
    expect(res.statusCode).toBe(200);
    const transcribe = res.json().ops.find((o: { op: string }) => o.op === 'transcribe');
    expect(transcribe).toMatchObject({ tokens: 1, unit: 'per_minute', labelFa: 'زیرنویس فارسی خودکار' });
  });

  it('estimates from the real media length', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/transcribe/estimate', headers: user.headers, payload: { assetId: videoId } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ op: 'transcribe', tokens: 1, sufficient: true });
    expect(res.json().available).toBe(10); // Free monthly grant
  });

  it('transcribe reserves tokens and enqueues an ai job', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/transcribe', headers: user.headers, payload: { assetId: videoId } });
    expect(res.statusCode).toBe(202);
    const body = res.json();
    expect(body.reservedTokens).toBe(1);
    expect(body.job).toMatchObject({ type: 'transcribe', status: 'queued' });

    const [row] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, body.job.id));
    expect(row!.tokensReserved).toBe(1);
    expect(row!.reservationId).toBeTruthy();
    const [reservation] = await t.db.select().from(schema.tokenReservations).where(eq(schema.tokenReservations.id, row!.reservationId!));
    expect(reservation!.status).toBe('active');
    expect(reservation!.amount).toBe(1);

    const qjob = await t.queueJob('ai', body.job.id);
    expect(qjob).toBeTruthy();
    expect(qjob!.data.type).toBe('transcribe');
    expect(qjob!.data.reservationId).toBe(row!.reservationId);
    expect(qjob!.opts.priority).toBe(PRIORITY.normal);
    expect(await available(user)).toBe(9);

    const got = await t.app.inject({ method: 'GET', url: `/v1/jobs/${body.job.id}`, headers: user.headers });
    expect(got.statusCode).toBe(200);
    expect(got.json().job.typeLabelFa).toBeTruthy();
    const list = await t.app.inject({ method: 'GET', url: '/v1/jobs', headers: user.headers });
    expect(list.json().items.map((j: { id: string }) => j.id)).toContain(body.job.id);

    // Cancel → reservation released, balance restored.
    const cancel = await t.app.inject({ method: 'POST', url: `/v1/jobs/${body.job.id}/cancel`, headers: user.headers });
    expect(cancel.statusCode).toBe(200);
    expect(await available(user)).toBe(10);
    expect(await t.queueJob('ai', body.job.id)).toBeFalsy();
    const again = await t.app.inject({ method: 'POST', url: `/v1/jobs/${body.job.id}/cancel`, headers: user.headers });
    expect(again.statusCode).toBe(409);
  });

  it('returns 402 with a Persian message and a top-up hint when tokens are insufficient', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/image_gen', headers: user.headers, payload: { prompt: 'یک فنجان چای روی میز چوبی', count: 4 } });
    expect(res.statusCode).toBe(402);
    const err = res.json().error;
    expect(err.code).toBe('INSUFFICIENT_TOKENS');
    expect(err.messageFa).toMatch(/توکن/);
    expect(err.messageFa).toMatch(/[۰-۹]/);
    expect(err.details).toMatchObject({ required: 16, available: 10, shortfall: 6 });
    expect(err.details.topUp.packagesEndpoint).toBe('/v1/wallet/packages');
    // Nothing was created.
    const jobs = await t.db.select().from(schema.jobs).where(eq(schema.jobs.type, 'image_gen'));
    expect(jobs).toHaveLength(0);
  });

  it('validates inputs and rejects unknown ops and foreign assets', async () => {
    const unknown = await t.app.inject({ method: 'POST', url: '/v1/ai/teleport', headers: user.headers, payload: {} });
    expect(unknown.statusCode).toBe(404);
    const bad = await t.app.inject({ method: 'POST', url: '/v1/ai/tts', headers: user.headers, payload: { text: '' } });
    expect(bad.statusCode).toBe(400);
    const other = await t.createUser();
    const foreign = await t.app.inject({ method: 'POST', url: '/v1/ai/transcribe', headers: other.headers, payload: { assetId: videoId } });
    expect(foreign.statusCode).toBe(404);
  });

  it('video_gen holds the generated preview like image_gen and reserves the clip only on confirm', async () => {
    const rich = await t.createUser();
    await t.creditTokens({ userId: rich.id }, 100);
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/video_gen', headers: rich.headers, payload: { prompt: 'موج‌های دریا هنگام غروب', durationSec: 5 } });
    expect(res.statusCode).toBe(202);
    // The preview is one generated image (4 tokens), not free.
    expect(res.json().reservedTokens).toBe(4);
    expect(res.json().estimate.tokens).toBe(40);
    const jobId = res.json().job.id as string;
    const preview = await t.queueJob('ai', jobId);
    expect(preview!.data.input).toMatchObject({ confirmed: false });
    expect(preview!.data.reservationId).toBeTruthy();
    expect(await available(rich)).toBe(106);

    // Confirming before the preview is ready is a conflict.
    const early = await t.app.inject({ method: 'POST', url: `/v1/jobs/${jobId}/confirm`, headers: rich.headers });
    expect(early.statusCode).toBe(409);

    // The worker finished the preview and is waiting for the user.
    await t.db.update(schema.jobs).set({ status: 'awaiting_confirmation' }).where(eq(schema.jobs.id, jobId));
    const confirm = await t.app.inject({ method: 'POST', url: `/v1/jobs/${jobId}/confirm`, headers: rich.headers });
    expect(confirm.statusCode).toBe(200);
    expect(confirm.json().reservedTokens).toBe(40);
    expect(confirm.json().job.status).toBe('queued');
    expect(await available(rich)).toBe(66);
    const final = await t.queueJob('ai', jobId);
    expect(final!.data.input).toMatchObject({ confirmed: true });
    expect(final!.data.reservationId).toBeTruthy();

    // A poor user is told up front.
    const poor = await t.app.inject({ method: 'POST', url: '/v1/ai/video_gen', headers: user.headers, payload: { prompt: 'موج‌های دریا', durationSec: 5 } });
    expect(poor.statusCode).toBe(402);
  });

  it('caps open video previews and refuses users who cannot pay preview + clip', async () => {
    const u = await t.createUser();
    await t.creditTokens({ userId: u.id }, 200);
    const post = () => t.app.inject({ method: 'POST', url: '/v1/ai/video_gen', headers: u.headers, payload: { prompt: 'کوه‌های برفی', durationSec: 5 } });
    for (let i = 0; i < 3; i += 1) expect((await post()).statusCode).toBe(202);
    const capped = await post();
    expect(capped.statusCode).toBe(429);
    expect(capped.json().error.messageFa).toBeTruthy();
    // 40 (clip) + 4 (preview) needed; 43 is not enough.
    const poor = await t.createUser();
    await t.creditTokens({ userId: poor.id }, 33);
    const short = await t.app.inject({ method: 'POST', url: '/v1/ai/video_gen', headers: poor.headers, payload: { prompt: 'کوه‌های برفی', durationSec: 5 } });
    expect(short.statusCode).toBe(402);
    expect(short.json().error.details).toMatchObject({ required: 44, previewTokens: 4 });
  });

  it('the estimate shows the generated preview price next to the clip price', async () => {
    const u = await t.createUser();
    await t.creditTokens({ userId: u.id }, 33);
    const body = { prompt: 'کوه‌های برفی', durationSec: 5 };
    const est = await t.app.inject({ method: 'POST', url: '/v1/ai/video_gen/estimate', headers: u.headers, payload: body });
    expect(est.statusCode).toBe(200);
    // 10 gift + 33 = 43 available; clip 40 + preview 4 = 44 needed, same rule as the 402 on run.
    expect(est.json()).toMatchObject({ tokens: 40, previewTokens: 4, available: 43, sufficient: false, requiresConfirmation: true });
    const run = await t.app.inject({ method: 'POST', url: '/v1/ai/video_gen', headers: u.headers, payload: body });
    expect(run.statusCode).toBe(402);
    await t.creditTokens({ userId: u.id }, 1);
    const ok = await t.app.inject({ method: 'POST', url: '/v1/ai/video_gen/estimate', headers: u.headers, payload: body });
    expect(ok.json()).toMatchObject({ previewTokens: 4, sufficient: true });
    const created = await t.app.inject({ method: 'POST', url: '/v1/ai/video_gen', headers: u.headers, payload: body });
    expect(created.statusCode).toBe(202);
    expect(created.json().reservedTokens).toBe(created.json().estimate.previewTokens);
    // Ops without a paid preview report 0.
    const tts = await t.app.inject({ method: 'POST', url: '/v1/ai/tts/estimate', headers: u.headers, payload: { text: 'سلام دوستان' } });
    expect(tts.json().previewTokens).toBe(0);
  });

  it('two overlapping confirms charge once and never release the winning reservation', async () => {
    const rich = await t.createUser();
    await t.creditTokens({ userId: rich.id }, 100);
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/video_gen', headers: rich.headers, payload: { prompt: 'کوه‌های برفی', durationSec: 5} });
    expect(res.statusCode).toBe(202);
    const jobId = res.json().job.id as string;
    await t.db.update(schema.jobs).set({ status: 'awaiting_confirmation' }).where(eq(schema.jobs.id, jobId));
    const before = await available(rich);
    // Both requests loaded the row while it was still awaiting confirmation (double click).
    const [row] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    const results = await Promise.allSettled([confirmJob(t.app, row!, rich.id), confirmJob(t.app, row!, rich.id)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'CONFLICT' });
    const [after] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    expect(after!.status).toBe('queued');
    const [reservation] = await t.db.select().from(schema.tokenReservations).where(eq(schema.tokenReservations.id, after!.reservationId!));
    expect(reservation!.status).toBe('active');
    expect(await available(rich)).toBe(before - 40);
  });

  it('a job past its commit point (outputs being stored) cannot be canceled into a refund', async () => {
    const u = await t.createUser();
    await t.creditTokens({ userId: u.id }, 10);
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/tts', headers: u.headers, payload: { text: 'سلام دنیا' } });
    expect(res.statusCode).toBe(202);
    const jobId = res.json().job.id as string;
    const spent = await available(u);
    // The worker marked the job running and reached ctx.commit (jobs.input.finalizing).
    await t.db
      .update(schema.jobs)
      .set({ status: 'running', input: sql`${schema.jobs.input} || '{"finalizing":true}'::jsonb` })
      .where(eq(schema.jobs.id, jobId));
    const cancel = await t.app.inject({ method: 'POST', url: `/v1/jobs/${jobId}/cancel`, headers: u.headers });
    expect(cancel.statusCode).toBe(409);
    expect(cancel.json().error.details).toMatchObject({ finalizing: true });
    const [row] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
    expect(row!.status).toBe('running');
    const [reservation] = await t.db.select().from(schema.tokenReservations).where(eq(schema.tokenReservations.id, row!.reservationId!));
    expect(reservation!.status).toBe('active');
    expect(await available(u)).toBe(spent);
  });

  it('team viewers cannot spend the team wallet', async () => {
    const owner = await t.createUser();
    const viewer = await t.createUser();
    const teamId = await t.createTeam(owner, { plan: 'business', members: [{ user: viewer, role: 'viewer' }] });
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/tts', headers: { ...viewer.headers, 'x-team-id': teamId }, payload: { text: 'سلام دنیا' } });
    expect(res.statusCode).toBe(403);
    const ok = await t.app.inject({ method: 'POST', url: '/v1/ai/tts', headers: { ...owner.headers, 'x-team-id': teamId }, payload: { text: 'سلام دنیا' } });
    expect(ok.statusCode).toBe(202);
    const [row] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, ok.json().job.id));
    expect(row!.teamId).toBe(teamId);
    // Business plan → high priority.
    const qjob = await t.queueJob('ai', ok.json().job.id);
    expect(qjob!.opts.priority).toBe(PRIORITY.high);
  });
});

describe('SSE progress stream', () => {
  let baseUrl: string;

  beforeAll(async () => {
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = t.app.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  interface Stream {
    status: number;
    headers: http.IncomingHttpHeaders;
    events: Array<Record<string, unknown>>;
    raw: () => string;
    waitFor(pred: (e: Record<string, unknown>) => boolean, ms?: number): Promise<Record<string, unknown>>;
    ended: Promise<void>;
    close(): void;
  }

  function open(path: string, headers: Record<string, string> = {}): Promise<Stream> {
    return new Promise((resolve, reject) => {
      const req = http.get(`${baseUrl}${path}`, { headers }, (res) => {
        let buf = '';
        let all = '';
        const events: Array<Record<string, unknown>> = [];
        const waiters: Array<{ pred: (e: Record<string, unknown>) => boolean; done: (e: Record<string, unknown>) => void }> = [];
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          buf += chunk;
          all += chunk;
          let idx: number;
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
            if (!data) continue;
            const ev = JSON.parse(data) as Record<string, unknown>;
            events.push(ev);
            for (const w of waiters.splice(0)) {
              if (w.pred(ev)) w.done(ev);
              else waiters.push(w);
            }
          }
        });
        const ended = new Promise<void>((r) => res.on('end', () => r()).on('close', () => r()));
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          events,
          raw: () => all,
          ended,
          close: () => req.destroy(),
          waitFor(pred, ms = 3000) {
            const hit = events.find(pred);
            if (hit) return Promise.resolve(hit);
            return new Promise((res2, rej2) => {
              const timer = setTimeout(() => rej2(new Error(`timed out; got ${JSON.stringify(events)}`)), ms);
              waiters.push({ pred, done: (e) => { clearTimeout(timer); res2(e); } });
            });
          },
        });
      });
      req.on('error', reject);
    });
  }

  it('delivers the snapshot, published progress, heartbeats and ends on a terminal status', async () => {
    const prev = sseConfig.heartbeatMs;
    sseConfig.heartbeatMs = 100;
    try {
      const res = await t.app.inject({ method: 'POST', url: '/v1/ai/transcribe', headers: user.headers, payload: { assetId: videoId } });
      const jobId = res.json().job.id as string;
      const stream = await open(`/v1/jobs/${jobId}/events?token=${encodeURIComponent(user.token)}`);
      expect(stream.status).toBe(200);
      expect(stream.headers['content-type']).toMatch(/text\/event-stream/);

      const snap = await stream.waitFor((e) => e.jobId === jobId);
      expect(snap.status).toBe('queued');

      await publishProgress(t.redis, { jobId, type: 'transcribe', status: 'running', progress: 42, messageFa: 'در حال تبدیل گفتار به متن', ts: Date.now() + 1000 });
      const running = await stream.waitFor((e) => e.status === 'running');
      expect(running.progress).toBe(42);
      expect(running.messageFa).toBe('در حال تبدیل گفتار به متن');

      await new Promise((r) => setTimeout(r, 250));
      expect(stream.raw()).toMatch(/: ping/);

      await publishProgress(t.redis, { jobId, type: 'transcribe', status: 'succeeded', progress: 100, ts: Date.now() + 2000 });
      await stream.waitFor((e) => e.status === 'succeeded');
      await stream.ended;
      expect(stream.events.map((e) => e.status)).toEqual(['queued', 'running', 'succeeded']);
    } finally {
      sseConfig.heartbeatMs = prev;
    }
  });

  it('accepts a job-scoped stream token and rejects other users', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/transcribe', headers: user.headers, payload: { assetId: videoId } });
    const jobId = res.json().job.id as string;
    const tok = await t.app.inject({ method: 'POST', url: `/v1/jobs/${jobId}/stream-token`, headers: user.headers });
    expect(tok.statusCode).toBe(200);
    const stream = await open(tok.json().url);
    expect(stream.status).toBe(200);
    await stream.waitFor((e) => e.jobId === jobId);
    await publishProgress(t.redis, { jobId, type: 'transcribe', status: 'failed', progress: 10, messageFa: 'خطا', ts: Date.now() + 1000 });
    await stream.ended;
    expect(stream.events.at(-1)!.status).toBe('failed');

    // A stream token is bound to its job.
    const other = await t.app.inject({ method: 'POST', url: '/v1/ai/transcribe', headers: user.headers, payload: { assetId: videoId } });
    const wrong = await t.app.inject({ method: 'GET', url: `/v1/jobs/${other.json().job.id}/events?streamToken=${encodeURIComponent(tok.json().streamToken)}` });
    expect(wrong.statusCode).toBe(401);

    const stranger = await t.createUser();
    const denied = await t.app.inject({ method: 'GET', url: `/v1/jobs/${jobId}/events?token=${encodeURIComponent(stranger.token)}` });
    expect(denied.statusCode).toBe(404);
    const anon = await t.app.inject({ method: 'GET', url: `/v1/jobs/${jobId}/events` });
    expect(anon.statusCode).toBe(401);
  });
});
