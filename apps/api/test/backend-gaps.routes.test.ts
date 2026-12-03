import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getBalance } from '@tadvingari/billing';
import { and, eq, schema } from '@tadvingari/db';
import { DEFAULT_TEXT_STYLE, DEFAULT_TRANSFORM, emptyProjectDoc, type ProjectDoc } from '@tadvingari/shared';
import { createEditorTestApp, setUserPlan, testVideo, type EditorTestApp, type EditorUser } from './editor-helpers';

/*
 * Cross-module wiring: CORS for the public API's Idempotency-Key, TTS voice list, autoRender
 * pass-through, video_gen ↔ project linking, premium library music on export, SSRF switch for
 * product links, and the refund when a job cannot be enqueued.
 */

let t: EditorTestApp;
let user: EditorUser;
let videoId: string;

beforeAll(async () => {
  t = await createEditorTestApp('gaps');
  user = await t.createUser();
  const up = await t.uploadFile(user, { data: await testVideo(3, 180, 320), filename: 'talk.mp4', mime: 'video/mp4', kind: 'video' });
  expect(up.statusCode).toBe(200);
  videoId = up.json().asset.id;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

async function richUser(tokens = 200): Promise<EditorUser> {
  const u = await t.createUser();
  await t.creditTokens({ userId: u.id }, tokens);
  return u;
}

async function createDocProject(u: EditorUser, doc: ProjectDoc): Promise<string> {
  const res = await t.app.inject({ method: 'POST', url: '/v1/projects', headers: u.headers, payload: { title: 'آزمایش', doc } });
  expect(res.statusCode).toBe(201);
  return res.json().project.id as string;
}

function textDoc(): ProjectDoc {
  const doc = emptyProjectDoc('9:16');
  doc.duration = 4;
  doc.tracks.push({
    id: 't1',
    kind: 'text',
    clips: [{ id: 'c1', kind: 'text', text: 'سلام', start: 0, duration: 4, style: { ...DEFAULT_TEXT_STYLE }, animation: 'none', transform: { ...DEFAULT_TRANSFORM } }],
  });
  return doc;
}

describe('CORS', () => {
  it('lets browsers send Idempotency-Key (and X-Team-Id) in preflight', async () => {
    const res = await t.app.inject({
      method: 'OPTIONS',
      url: '/v1/public/renders',
      headers: { origin: 'http://localhost:3000', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-api-key,idempotency-key,x-team-id' },
    });
    expect(res.statusCode).toBe(204);
    const allowed = String(res.headers['access-control-allow-headers']).toLowerCase().split(',').map((h) => h.trim());
    expect(allowed).toEqual(expect.arrayContaining(['idempotency-key', 'x-team-id', 'x-api-key']));
  });
});

describe('GET /v1/ai/voices', () => {
  it('lists the provider voices with one default per language', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/v1/ai/voices?language=fa' });
    expect(res.statusCode).toBe(200);
    const voices = res.json().voices as { id: string; nameFa: string; language: string; gender: string; default: boolean }[];
    expect(voices.length).toBeGreaterThanOrEqual(3);
    expect(voices.every((v) => v.language === 'fa' && v.nameFa && ['female', 'male', 'neutral'].includes(v.gender))).toBe(true);
    expect(voices.filter((v) => v.default)).toHaveLength(1);
    const all = (await t.app.inject({ method: 'GET', url: '/v1/ai/voices' })).json().voices as { language: string; default: boolean }[];
    expect(new Set(all.map((v) => v.language)).size).toBeGreaterThan(1);
    expect(all.filter((v) => v.default).length).toBe(new Set(all.map((v) => v.language)).size);
    expect((await t.app.inject({ method: 'GET', url: '/v1/ai/voices?language=xx' })).statusCode).toBe(400);
  });

  it('accepts listed voices and rejects unknown ones (Persian error)', async () => {
    const u = await richUser();
    const bad = await t.app.inject({ method: 'POST', url: '/v1/ai/tts', headers: u.headers, payload: { text: 'سلام دوستان', voice: 'en-emma' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.messageFa).toMatch(/صدا/);
    expect(bad.json().error.details.voices).toContain('fa-sara');
    const ok = await t.app.inject({ method: 'POST', url: '/v1/ai/tts', headers: u.headers, payload: { text: 'سلام دوستان', voice: 'fa-sara' } });
    expect(ok.statusCode).toBe(202);
    expect((await t.queueJob('ai', ok.json().job.id))!.data.input).toMatchObject({ voice: 'fa-sara' });
  });
});

describe('autoRender pass-through', () => {
  it('text_to_video keeps autoRender in the job input (default false)', async () => {
    const u = await richUser();
    const on = await t.app.inject({ method: 'POST', url: '/v1/ai/text_to_video', headers: u.headers, payload: { prompt: 'معرفی کافه‌ای دنج با قهوهٔ تازه', autoRender: true } });
    expect(on.statusCode).toBe(202);
    expect((await t.queueJob('ai', on.json().job.id))!.data.input).toMatchObject({ autoRender: true });
    const [row] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, on.json().job.id));
    expect(row!.input).toMatchObject({ autoRender: true });
    const off = await t.app.inject({ method: 'POST', url: '/v1/ai/text_to_video', headers: u.headers, payload: { prompt: 'معرفی کافه‌ای دنج با قهوهٔ تازه' } });
    expect((await t.queueJob('ai', off.json().job.id))!.data.input).toMatchObject({ autoRender: false });
  });

  it('long_to_shorts keeps autoRender in the job input', async () => {
    const u = await richUser();
    const up = await t.uploadFile(u, { data: await testVideo(3, 180, 320), filename: 'long.mp4', mime: 'video/mp4', kind: 'video' });
    const assetId = up.json().asset.id as string;
    // Pretend the upload is a long talk (length is read from the asset row).
    await t.db.update(schema.assets).set({ durationSec: 180 }).where(eq(schema.assets.id, assetId));
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/long_to_shorts', headers: u.headers, payload: { assetId, autoRender: true, count: 2 } });
    expect(res.statusCode).toBe(202);
    expect((await t.queueJob('ai', res.json().job.id))!.data.input).toMatchObject({ autoRender: true, count: 2 });
  });
});

describe('video_gen ↔ project', () => {
  it('links the preview job to the project so GET /v1/jobs?projectId= resumes it', async () => {
    const u = await richUser();
    const projectId = await createDocProject(u, textDoc());
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/video_gen', headers: u.headers, payload: { prompt: 'موج‌های دریا هنگام غروب', durationSec: 5, projectId } });
    expect(res.statusCode).toBe(202);
    const jobId = res.json().job.id as string;
    expect(res.json().job.projectId).toBe(projectId);
    // Worker finished the preview; after a reload the editor lists the project's jobs.
    await t.db.update(schema.jobs).set({ status: 'awaiting_confirmation' }).where(eq(schema.jobs.id, jobId));
    const list = await t.app.inject({ method: 'GET', url: `/v1/jobs?projectId=${projectId}&status=awaiting_confirmation`, headers: u.headers });
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((j: { id: string }) => j.id)).toEqual([jobId]);
    // Confirm keeps the link.
    const confirm = await t.app.inject({ method: 'POST', url: `/v1/jobs/${jobId}/confirm`, headers: u.headers });
    expect(confirm.statusCode).toBe(200);
    expect(confirm.json().job.projectId).toBe(projectId);
  });

  it('refuses another user’s project', async () => {
    const owner = await richUser();
    const projectId = await createDocProject(owner, textDoc());
    const other = await richUser();
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/video_gen', headers: other.headers, payload: { prompt: 'موج‌های دریا', durationSec: 5, projectId } });
    expect(res.statusCode).toBe(404);
  });
});

describe('premium library music on export', () => {
  let trackAssetId: string;
  let trackId: string;

  beforeAll(async () => {
    const [asset] = await t.db
      .insert(schema.assets)
      .values({ ownerType: 'system', userId: null, teamId: null, kind: 'audio', status: 'ready', source: 'system', storageKey: `system/music/${randomUUID()}.mp3`, filename: 'premium.mp3', mime: 'audio/mpeg', sizeBytes: 1000, durationSec: 30 })
      .returning();
    trackAssetId = asset!.id;
    const [track] = await t.db
      .insert(schema.musicTracks)
      .values({ slug: `premium-${randomUUID().slice(0, 8)}`, title: 'Golden Hour', titleFa: 'ساعت طلایی', artist: 'Tadvingari', kind: 'music', license: 'Tadvingari-Original', assetId: trackAssetId, premium: true, durationSec: 30 })
      .returning();
    trackId = track!.id;
  });

  function docWithTrack(): ProjectDoc {
    const doc = textDoc();
    doc.tracks.push({ id: 'a1', kind: 'audio', clips: [{ id: 'm1', kind: 'audio', assetId: trackAssetId, start: 0, duration: 4, mediaStart: 0, speed: 1, volume: 0.5, fadeIn: 0, fadeOut: 0 }] });
    return doc;
  }

  it('blocks a Free export with a clear Persian error and shows it in the estimate', async () => {
    const free = await t.createUser();
    const projectId = await createDocProject(free, docWithTrack());
    const est = await t.app.inject({ method: 'GET', url: `/v1/projects/${projectId}/export/estimate?quality=720p`, headers: free.headers });
    expect(est.statusCode).toBe(200);
    expect(est.json().lockedMusic).toEqual([{ id: trackId, assetId: trackAssetId, title: 'ساعت طلایی' }]);
    expect(est.json().messageFa).toMatch(/ساعت طلایی/);

    const res = await t.app.inject({ method: 'POST', url: `/v1/projects/${projectId}/export`, headers: free.headers, payload: { quality: '720p' } });
    expect(res.statusCode).toBe(403);
    const err = res.json().error;
    expect(err.code).toBe('PLAN_REQUIRED');
    expect(err.messageFa).toContain('«ساعت طلایی»');
    expect(err.messageFa).toMatch(/پلن حرفه‌ای/);
    expect(err.details).toMatchObject({ reason: 'premium_music', requiredPlan: 'pro' });
    expect(await t.db.select().from(schema.jobs).where(and(eq(schema.jobs.projectId, projectId), eq(schema.jobs.type, 'render')))).toHaveLength(0);
  });

  it('allows it on Pro, and Free exports without premium music are unaffected', async () => {
    const pro = await t.createUser({ plan: 'pro' });
    await setUserPlan(t.db, pro.id, 'pro');
    const proProject = await createDocProject(pro, docWithTrack());
    const est = await t.app.inject({ method: 'GET', url: `/v1/projects/${proProject}/export/estimate?quality=720p`, headers: pro.headers });
    expect(est.json().lockedMusic).toEqual([]);
    expect((await t.app.inject({ method: 'POST', url: `/v1/projects/${proProject}/export`, headers: pro.headers, payload: { quality: '720p' } })).statusCode).toBe(202);

    const free = await t.createUser();
    const plain = await createDocProject(free, textDoc());
    expect((await t.app.inject({ method: 'POST', url: `/v1/projects/${plain}/export`, headers: free.headers, payload: { quality: '720p' } })).statusCode).toBe(202);
  });
});

describe('SSRF: product links', () => {
  it('rejects private/loopback product URLs by default, even outside production', async () => {
    expect(t.env.NODE_ENV).toBe('test');
    expect(t.env.ALLOW_PRIVATE_FETCH).toBe(false);
    const u = await richUser();
    for (const productUrl of ['http://127.0.0.1:8080/p/1', 'http://localhost/p', 'http://10.0.0.5/p', 'http://[::1]/p']) {
      const res = await t.app.inject({ method: 'POST', url: '/v1/ai/text_to_video', headers: u.headers, payload: { productUrl } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details.issues[0].path).toBe('productUrl');
    }
    const pub = await t.app.inject({ method: 'POST', url: '/v1/ai/text_to_video', headers: u.headers, payload: { productUrl: 'https://shop.example.com/p/1' } });
    expect(pub.statusCode).toBe(202);
  });

  it('allows them only with ALLOW_PRIVATE_FETCH=true (tests)', async () => {
    const open = await createEditorTestApp('gaps_open', { env: { ALLOW_PRIVATE_FETCH: 'true' } });
    try {
      const u = await open.createUser();
      await open.creditTokens({ userId: u.id }, 100);
      const res = await open.app.inject({ method: 'POST', url: '/v1/ai/text_to_video', headers: u.headers, payload: { productUrl: 'http://127.0.0.1:8080/p/1' } });
      expect(res.statusCode).toBe(202);
    } finally {
      await open.close();
    }
  });
});

describe('refund when the queue is down', () => {
  it('releases the reservation and answers 503 in Persian', async () => {
    const u = await t.createUser();
    const walletId = await t.creditTokens({ userId: u.id }, 50);
    // Issues the monthly gift too, so the balance below is final.
    const before = (await t.app.inject({ method: 'GET', url: '/v1/ai/estimate?op=tts&seconds=10', headers: u.headers })).json().available as number;
    expect(before).toBe((await getBalance(t.db, walletId)).available);
    const app = t.app as unknown as { enqueue: unknown };
    const original = app.enqueue;
    app.enqueue = async () => {
      throw new Error('redis unavailable');
    };
    try {
      const tts = await t.app.inject({ method: 'POST', url: '/v1/ai/tts', headers: u.headers, payload: { text: 'سلام دوستان عزیز' } });
      expect(tts.statusCode).toBe(503);
      expect(tts.json().error.messageFa).toMatch(/توکنی از شما کسر نشد/);
    } finally {
      app.enqueue = original;
    }
    expect((await getBalance(t.db, walletId)).available).toBe(before);
    const [job] = await t.db.select().from(schema.jobs).where(and(eq(schema.jobs.type, 'tts'), eq(schema.jobs.userId, u.id)));
    expect(job!.status).toBe('failed');
    const [reservation] = await t.db.select().from(schema.tokenReservations).where(eq(schema.tokenReservations.id, job!.reservationId!));
    expect(reservation!.status).toBe('released');
  });
});
