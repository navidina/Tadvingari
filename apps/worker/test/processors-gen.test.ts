import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderMockImage, sniffImageMime } from '@tadvingari/ai';
import { eq, schema } from '@tadvingari/db';
import { frameStats, grabGrayFrame, probe } from '@tadvingari/renderer';
import { projectDocSchema, type ProjectDoc } from '@tadvingari/shared';
import { getTemplate } from '@tadvingari/templates';
import { readFile } from 'node:fs/promises';
import {
  assetPath,
  assetRow,
  balanceOf,
  createHarness,
  createJob,
  createUser,
  fakeJob,
  HAS_BROWSER,
  makeVideo,
  reservationRow,
  run,
  uploadAsset,
  type Harness,
  type TestUser,
} from './helpers';
import { runJob, type WorkerRuntimeWithBilling } from '../src/index';

let h: Harness;
let user: TestUser;
let server: Server;
let baseUrl = '';
let imageRequests = 0;

const PRODUCT_HTML = (base: string) => `<!doctype html><html lang="fa"><head><meta charset="utf-8">
<title>کرم آبرسان گیاهی | فروشگاه نمونه</title>
<meta property="og:title" content="کرم آبرسان گیاهی">
<meta property="og:description" content="کرم آبرسان با عصارهٔ آلوئه‌ورا، مناسب انواع پوست، ۵۰ میلی‌لیتر">
<meta property="og:image" content="${base}/img/1.png">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"کرم آبرسان گیاهی","image":["${base}/img/1.png","${base}/img/2.png"],"description":"کرم آبرسان با عصارهٔ آلوئه‌ورا","offers":{"@type":"Offer","price":"450000","priceCurrency":"IRR"}}</script>
</head><body><h1>کرم آبرسان گیاهی</h1><p>قیمت: ۴۵۰٬۰۰۰ ریال</p></body></html>`;

async function docOf(versionId: string): Promise<ProjectDoc> {
  const [v] = await h.tdb.db.select().from(schema.projectVersions).where(eq(schema.projectVersions.id, versionId));
  return v!.doc as ProjectDoc;
}

beforeAll(async () => {
  h = await createHarness('wgen');
  user = await createUser(h, { tokens: 500 });
  server = createServer((req, res) => {
    if (req.url === '/product') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(PRODUCT_HTML(baseUrl));
    } else if (req.url?.startsWith('/img/')) {
      imageRequests += 1;
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(Buffer.from(renderMockImage(`product ${req.url}`, 480, 480)));
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  await h?.close();
});

describe('director', () => {
  it('turns an LLM plan over the template catalog into a valid project with the user assets', async () => {
    const img = await uploadAsset(h, user, await writePng('logo-src', 600, 600), 'image', 'image/png');
    const job = await createJob(h, user, 'director', { prompt: 'یک ویدیوی تبلیغاتی برای حراج پاییزه فروشگاه لباس با تخفیف ۳۰ درصد', aspect: '9:16', targetDurationSec: 15, assetIds: [img.id] });
    const res = await run(h, job.payload);
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { projectId: string; versionId: string; doc: ProjectDoc };
    expect(projectDocSchema.safeParse(out.doc).success).toBe(true);
    const doc = await docOf(out.versionId);
    expect(doc.aspect).toBe('9:16');
    const motion = doc.tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'motion');
    expect(motion.length).toBeGreaterThan(0);
    for (const c of motion) expect(c.kind === 'motion' && getTemplate(c.templateId)).toBeTruthy();
    expect(doc.duration).toBeGreaterThan(5);
    const [p] = await h.tdb.db.select().from(schema.projects).where(eq(schema.projects.id, out.projectId));
    expect(p!.userId).toBe(user.id);
    expect(p!.currentVersionId).toBe(out.versionId);
    expect(res.row.tokensCharged).toBe(5);
    expect((await reservationRow(h, job.reservationId!)).status).toBe('settled');
  });
});

describe('text_to_video', () => {
  it('builds a narrated, captioned project from a product link (images scraped, real voice-over)', async () => {
    imageRequests = 0;
    const job = await createJob(h, user, 'text_to_video', { productUrl: `${baseUrl}/product`, aspect: '9:16', targetDurationSec: 15 });
    const res = await run(h, job.payload);
    expect(res.row.error).toBeNull();
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { projectId: string; versionId: string; script: string; voiceAssetId: string };
    expect(out.script.length).toBeGreaterThan(10);
    expect(imageRequests).toBeGreaterThan(0);
    const voice = await assetRow(h, out.voiceAssetId);
    const vinfo = await probe(assetPath(h, voice));
    expect(vinfo.hasAudio).toBe(true);
    const doc = await docOf(out.versionId);
    expect(doc.captions?.segments.length).toBeGreaterThan(0);
    const clips = doc.tracks.flatMap((t) => t.clips);
    expect(clips.some((c) => c.kind === 'audio' && c.assetId === voice.id)).toBe(true);
    // Product images were stored and used (as image clips or template image params).
    const products = await h.tdb.db.select().from(schema.assets).where(eq(schema.assets.userId, user.id));
    const productImages = products.filter((a) => (a.meta as { generator?: string }).generator === 'product_link');
    expect(productImages.length).toBeGreaterThan(0);
    const used = JSON.stringify(doc);
    expect(productImages.some((a) => used.includes(a.id))).toBe(true);
    // Captions are within the voice-over.
    const last = doc.captions!.segments.at(-1)!;
    expect(last.end).toBeLessThanOrEqual(doc.duration + 0.01);
    // base 5 + TTS 3/min + captions 1/min for the first started minute.
    expect(res.row.tokensCharged).toBe(9);
  });

  it('refunds when the product page cannot be fetched', async () => {
    const before = await balanceOf(h, user.walletId);
    const job = await createJob(h, user, 'text_to_video', { productUrl: `${baseUrl}/missing`, aspect: '9:16' });
    const res = await run(h, job.payload, 3);
    expect(res.row.status).toBe('failed');
    expect((res.row.error as { code: string }).code).toBe('BAD_REQUEST');
    expect((await reservationRow(h, job.reservationId!)).status).toBe('released');
    expect((await balanceOf(h, user.walletId)).available).toBe(before.available);
  });

  it('blocks product links on private hosts without ALLOW_PRIVATE_FETCH (even outside production)', async () => {
    const before = await balanceOf(h, user.walletId);
    const job = await createJob(h, user, 'text_to_video', { productUrl: `${baseUrl}/product`, aspect: '9:16' });
    const strict = Object.assign(Object.create(h.runtime) as WorkerRuntimeWithBilling, { env: { ...h.env, NODE_ENV: 'development', ALLOW_PRIVATE_FETCH: false } });
    await runJob(strict, fakeJob(job.payload, 3)).catch(() => undefined);
    const [row] = await h.tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, job.payload.jobId));
    expect(row!.status).toBe('failed');
    expect(row!.error).toMatchObject({ code: 'BAD_REQUEST', details: { reason: 'blocked' } });
    expect((await reservationRow(h, job.reservationId!)).status).toBe('released');
    expect((await balanceOf(h, user.walletId)).available).toBe(before.available);
  });

  it('enqueues a follow-up render when autoRender is set', async () => {
    const job = await createJob(h, user, 'text_to_video', { prompt: 'معرفی کوتاه کافه‌ای دنج در مرکز شهر با قهوهٔ تازه', aspect: '1:1', targetDurationSec: 8, autoRender: true });
    const res = await run(h, job.payload);
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { renderJobId?: string; projectId: string };
    expect(out.renderJobId).toBeTruthy();
    const [r] = await h.tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, out.renderJobId!));
    expect(r!.type).toBe('render');
    expect(r!.status).toBe('queued');
    expect(r!.projectId).toBe(out.projectId);
    expect((r!.input as { quality: string; watermark: boolean }).quality).toBe('720p');
    expect((r!.input as { watermark: boolean }).watermark).toBe(true);
    expect(r!.priority).toBe(20);
  });
});

describe('long_to_shorts', () => {
  it('cuts a long talk into short projects with windowed captions', async () => {
    const silences: [number, number][] = [];
    for (let t = 4; t < 60; t += 5) silences.push([t, t + 0.8]);
    const file = await makeVideo(h, 'talk', 60, silences);
    const asset = await uploadAsset(h, user, file, 'video', 'video/mp4');
    const job = await createJob(h, user, 'long_to_shorts', { assetId: asset.id, count: 2, targetDurationSec: 15, aspect: '9:16' }, { estimate: { seconds: 60 } });
    const res = await run(h, job.payload);
    expect(res.row.error).toBeNull();
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { shorts: { projectId: string; versionId: string; start: number; end: number; title: string }[] };
    expect(out.shorts.length).toBeGreaterThan(0);
    expect(out.shorts.length).toBeLessThanOrEqual(2);
    for (const s of out.shorts) {
      const doc = await docOf(s.versionId);
      expect(doc.aspect).toBe('9:16');
      const v = doc.tracks.flatMap((t) => t.clips).find((c) => c.kind === 'video');
      expect(v && v.kind === 'video' && v.mediaStart).toBeCloseTo(s.start, 2);
      expect(doc.duration).toBeCloseTo(s.end - s.start, 1);
      for (const seg of doc.captions?.segments ?? []) {
        expect(seg.start).toBeGreaterThanOrEqual(0);
        expect(seg.end).toBeLessThanOrEqual(doc.duration + 0.01);
      }
    }
    const [t] = await h.tdb.db.select().from(schema.transcripts).where(eq(schema.transcripts.assetId, asset.id));
    expect(t).toBeTruthy();
    expect(res.row.tokensCharged).toBe(2);
  });

  it('a retried attempt reuses the shorts and renders of the earlier attempt (no duplicates)', async () => {
    const u = await createUser(h, { tokens: 50 });
    const silences: [number, number][] = [];
    for (let t = 4; t < 40; t += 5) silences.push([t, t + 0.8]);
    const asset = await uploadAsset(h, u, await makeVideo(h, 'talk-retry', 40, silences), 'video', 'video/mp4');
    const job = await createJob(h, u, 'long_to_shorts', { assetId: asset.id, count: 2, targetDurationSec: 12, aspect: '9:16', autoRender: true }, { estimate: { seconds: 40 } });
    const first = await run(h, job.payload);
    expect(first.row.status).toBe('succeeded');
    const countOwned = async () => ({
      projects: (await h.tdb.db.select({ id: schema.projects.id }).from(schema.projects).where(eq(schema.projects.userId, u.id))).length,
      renders: (await h.tdb.db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.userId, u.id))).filter(Boolean).length,
      usage: (await h.tdb.db.select().from(schema.renderUsage).where(eq(schema.renderUsage.userId, u.id)))[0]?.secondsUsed ?? 0,
    });
    const before = await countOwned();
    expect(before.projects).toBeGreaterThan(0);
    // The process died after the shorts were written but before the job was marked done:
    // BullMQ delivers the same job again.
    await h.tdb.db.update(schema.jobs).set({ status: 'running', output: null }).where(eq(schema.jobs.id, job.payload.jobId));
    const second = await run(h, job.payload);
    expect(second.row.status).toBe('succeeded');
    expect(await countOwned()).toEqual(before);
    const ids = (r: typeof first) => (r.row.output as { shorts: { projectId: string; renderJobId?: string }[] }).shorts.map((s) => [s.projectId, s.renderJobId]);
    expect(ids(second)).toEqual(ids(first));
  });
});

describe('image_gen / bg_remove', () => {
  it('generates real PNG images per aspect', async () => {
    const job = await createJob(h, user, 'image_gen', { prompt: 'منظرهٔ کوهستان در طلوع آفتاب', aspect: '9:16', count: 2 }, { estimate: { count: 2 } });
    const res = await run(h, job.payload);
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { assetIds: string[] };
    expect(out.assetIds).toHaveLength(2);
    for (const id of out.assetIds) {
      const a = await assetRow(h, id);
      expect(a.width).toBe(768);
      expect(a.height).toBe(1344);
      expect(sniffImageMime(new Uint8Array(await readFile(assetPath(h, a))))).toBe('image/png');
      expect(a.thumbnailKey).toBeTruthy();
    }
    expect(res.row.tokensCharged).toBe(8);
  });

  it('removes the background into a transparent PNG', async () => {
    const img = await uploadAsset(h, user, await writePng('photo', 320, 240), 'image', 'image/png');
    const job = await createJob(h, user, 'bg_remove', { assetId: img.id }, { estimate: { count: 1 } });
    const res = await run(h, job.payload);
    expect(res.row.status).toBe('succeeded');
    const out = await assetRow(h, (res.row.output as { assetId: string }).assetId);
    expect(out.mime).toBe('image/png');
    expect(out.filename).toMatch(/-no-bg\.png$/);
    const bytes = new Uint8Array(await readFile(assetPath(h, out)));
    expect(sniffImageMime(bytes)).toBe('image/png');
    expect(bytes[25]).toBe(6); // PNG colour type 6 = RGBA
  });
});

describe('video_gen', () => {
  it('previews first, then generates a real clip after confirmation', async () => {
    // The API holds one image_gen worth of tokens for a generated preview.
    const beforePreview = await balanceOf(h, user.walletId);
    const first = await createJob(h, user, 'video_gen', { prompt: 'موج‌های دریا در غروب', aspect: '9:16', durationSec: 5, confirmed: false }, { reserved: 4 });
    const preview = await run(h, first.payload);
    expect(preview.outcome).toBe('awaiting_confirmation');
    expect(preview.row.status).toBe('awaiting_confirmation');
    const pout = preview.row.output as { previewAssetId: string };
    expect((await assetRow(h, pout.previewAssetId)).kind).toBe('image');
    // The generated preview is a real image generation: charged like image_gen, not free.
    expect(preview.row.tokensCharged).toBe(4);
    expect(preview.row.reservationId).toBeNull();
    expect((await reservationRow(h, first.reservationId!)).status).toBe('settled');
    const afterPreview = await balanceOf(h, user.walletId);
    expect(afterPreview.balance).toBe(beforePreview.balance - 4);
    expect(afterPreview.reserved).toBe(beforePreview.reserved);

    const before = await balanceOf(h, user.walletId);
    const confirmed = await createJob(h, user, 'video_gen', { prompt: 'موج‌های دریا در غروب', aspect: '9:16', durationSec: 5, confirmed: true }, { estimate: { seconds: 5 } });
    expect(confirmed.reserved).toBe(40);
    const res = await run(h, confirmed.payload);
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { assetId: string; durationSec: number };
    const v = await assetRow(h, out.assetId);
    const info = await probe(assetPath(h, v));
    expect(info.hasVideo).toBe(true);
    expect(info.width).toBe(720);
    expect(info.height).toBe(1280);
    expect(info.durationSec).toBeGreaterThan(4);
    expect(res.row.tokensCharged).toBe(40);
    expect((await balanceOf(h, user.walletId)).balance).toBe(before.balance - 40);
  });
});

describe.skipIf(!HAS_BROWSER)('cover', () => {
  it('renders a Persian title cover over a video frame and sets the project thumbnail', async () => {
    const file = await makeVideo(h, 'cover-src', 4);
    const asset = await uploadAsset(h, user, file, 'video', 'video/mp4');
    const { projectId } = await (await import('./helpers')).createUserProject(h, user, {
      schemaVersion: 1,
      aspect: '9:16',
      fps: 30,
      duration: 4,
      background: '#000000',
      tracks: [{ id: 't', kind: 'video', clips: [{ id: 'c', kind: 'video', assetId: asset.id, start: 0, duration: 4, mediaStart: 0, speed: 1, volume: 1, fit: 'cover', transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 } }] }],
    });
    const job = await createJob(h, user, 'cover', { title: 'سه ترفند ساده برای عکاسی با موبایل', subtitle: 'قسمت اول', aspect: '9:16', projectId }, { estimate: { count: 1 } });
    const res = await run(h, job.payload);
    expect(res.row.error).toBeNull();
    expect(res.row.status).toBe('succeeded');
    const cover = await assetRow(h, (res.row.output as { assetId: string }).assetId);
    expect(cover.width).toBe(1080);
    expect(cover.height).toBe(1920);
    const frame = await grabGrayFrame(assetPath(h, cover), 0);
    expect(frameStats(frame).stddev).toBeGreaterThan(10);
    const [p] = await h.tdb.db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
    expect(p!.thumbnailAssetId).toBe(cover.id);
    expect(res.row.tokensCharged).toBe(4);
  });
});

async function writePng(name: string, w: number, ht: number): Promise<string> {
  const { writeFile } = await import('node:fs/promises');
  const file = `${h.dir}/${name}.png`;
  await writeFile(file, renderMockImage(name, w, ht));
  return file;
}
