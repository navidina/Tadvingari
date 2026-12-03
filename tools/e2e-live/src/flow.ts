import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sql } from '@tadvingari/db';
import { toPersianDigits } from '@tadvingari/shared';
import { ApiError, Client, sleep } from './client';
import type { FixtureServer } from './fixtures';
import { verifyTadvSignature } from './fixtures';
import { contactSheet, extractFrame, meanVolumeDb, probeFile, type ProbeInfo } from './media';
import type { Report } from './report';
import { log } from './report';
import type { Stack } from './stack';

const exec = promisify(execFile);

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

export interface Files {
  clip: string;
  silentClip: string;
  productImage: string;
}

export interface Ctx {
  stack: Stack;
  api: Client;
  report: Report;
  out: string;
  files: Files;
  fixtures: FixtureServer;
  phone: string;
  userId?: string;
  assetId?: string;
  projectId?: string;
  renders: Record<string, { file: string; probe: ProbeInfo; renderSec: number; jobId: string; frames: string[] }>;
  extra: Record<string, unknown>;
}

const TERMINAL = new Set(['succeeded', 'failed', 'canceled', 'awaiting_confirmation']);

// ---------------------------------------------------------------------------------------- helpers

export async function waitJob(ctx: Ctx, jobId: string, timeoutMs = 10 * 60_000, client: Client = ctx.api): Promise<Json> {
  const until = Date.now() + timeoutMs;
  let last = -1;
  for (;;) {
    const { job } = await client.get(`/v1/jobs/${jobId}`);
    if (job.progress !== last && job.progress % 25 === 0) log(`    … ${job.type} ${job.status} ${job.progress}%`);
    last = job.progress;
    if (TERMINAL.has(job.status)) return job;
    if (Date.now() > until) throw new Error(`job ${jobId} (${job.type}) still ${job.status} after ${timeoutMs} ms`);
    await sleep(700);
  }
}

async function wallet(ctx: Ctx, teamId?: string): Promise<{ balance: number; reserved: number; available: number }> {
  return ctx.api.get('/v1/wallet', teamId ? { teamId } : {});
}

async function reservationOf(ctx: Ctx, jobId: string): Promise<{ status: string; amount: number; settled_amount: number | null } | null> {
  const res = await ctx.stack.db.db.execute(sql`select status, amount, settled_amount from token_reservations where job_id = ${jobId} order by created_at desc limit 1`);
  return (res.rows[0] as { status: string; amount: number; settled_amount: number | null } | undefined) ?? null;
}

async function download(url: string, file: string): Promise<number> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${url} → ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(file, buf);
  return buf.length;
}

/**
 * Edge energy (mean absolute luma difference between neighbouring pixels, 0..255) of the top-left
 * box where the free-tier watermark sits. The test clip is a smooth gradient there (the moving disc,
 * the motion title and the captions never reach it), so ≈ 0–1 means a clean corner and the
 * watermark's text and logo push it well above that.
 */
export async function watermarkCornerEdges(frame: string): Promise<number> {
  const W = 180;
  const { stdout } = await exec(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-i', frame, '-frames:v', '1', '-vf', `crop=iw*0.25:ih*0.055:0:0,scale=${W}:-2`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'],
    { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 },
  );
  const px = stdout as unknown as Buffer;
  const H = Math.floor(px.length / W);
  let sum = 0;
  let n = 0;
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const i = y * W + x;
      sum += Math.abs(px[i]! - px[i + 1]!) + Math.abs(px[i]! - px[i + W]!);
      n += 2;
    }
  }
  return Math.round((sum / Math.max(1, n)) * 100) / 100;
}

/** Media (uncut) time of an output time after `cuts` were removed. */
export function unmapTime(t: number, cuts: { start: number; end: number }[]): number {
  let src = t;
  for (const c of [...cuts].sort((a, b) => a.start - b.start)) {
    if (c.start <= src) src += c.end - c.start;
    else break;
  }
  return src;
}

/** Output time of an uncut-timeline time after `cuts` are removed (null when inside a cut). */
export function remapTime(t: number, cuts: { start: number; end: number }[]): number | null {
  let shift = 0;
  for (const c of [...cuts].sort((a, b) => a.start - b.start)) {
    if (t >= c.end) shift += c.end - c.start;
    else if (t >= c.start) return null;
  }
  return t - shift;
}

/** Mid-times (output timeline) of the first caption segments that survive the cuts. */
function captionFrameTimes(doc: Json, n: number): number[] {
  const cuts = doc.cuts ?? [];
  const out: number[] = [];
  for (const seg of doc.captions?.segments ?? []) {
    const mid = (seg.start + seg.end) / 2;
    const t = remapTime(mid, cuts);
    if (t !== null) out.push(Math.round(t * 100) / 100);
    if (out.length >= n) break;
  }
  return out;
}

/** Upload a local file as an asset (create → upload instructions → upload → complete). */
async function uploadAsset(ctx: Ctx, file: string, kind: 'video' | 'image' | 'audio', mime: string, client: Client = ctx.api, teamId?: string): Promise<Json> {
  const size = (await stat(file)).size;
  const created = await client.post('/v1/assets', { kind, filename: path.basename(file), mime, sizeBytes: size }, teamId ? { teamId } : {});
  const up = created.upload;
  const bytes = await readFile(file);
  let res: Response;
  if (up.method === 'PUT') {
    res = await fetch(up.url, { method: 'PUT', headers: up.headers, body: bytes });
  } else {
    const form = new FormData();
    form.append(up.fileField ?? 'file', new Blob([bytes], { type: mime }), path.basename(file));
    const headers: Record<string, string> = { ...up.headers };
    delete headers['content-type'];
    if (up.url.startsWith(ctx.stack.apiUrl) && up.url.includes('/v1/assets/')) headers.authorization = `Bearer ${client.token}`;
    res = await fetch(up.url, { method: 'POST', headers, body: form });
  }
  if (!res.ok) throw new Error(`upload → ${res.status} ${await res.text()}`);
  const done = await client.post(`/v1/assets/${created.asset.id}/complete`, {}, teamId ? { teamId } : {});
  return { ...done.asset, uploadMethod: up.method, uploadUrlHost: new URL(up.url).pathname.split('/').slice(0, 3).join('/') };
}

async function otpCodeFromLog(ctx: Ctx, phone: string, since: number): Promise<string | null> {
  const api = ctx.stack.procs.find((p) => p.name === 'api')!;
  const until = Date.now() + 10_000;
  const last4 = phone.slice(-4);
  while (Date.now() < until) {
    const tail = api.tail().slice(since);
    const matches = [...tail.matchAll(/\[sms:console\] OTP for (\S+): (\d{4,8})/g)].filter((m) => m[1]!.endsWith(last4));
    if (matches.length) return matches.at(-1)![2]!;
    await sleep(200);
  }
  return null;
}

export async function login(ctx: Ctx, phone: string): Promise<{ accessToken: string; user: Json; isNewUser: boolean }> {
  const api = ctx.stack.procs.find((p) => p.name === 'api')!;
  const mark = api.tail().length;
  const reqRes = await ctx.api.post('/v1/auth/otp/request', { phone }, { token: '' });
  ctx.extra.lastOtpAt = Date.now();
  let code = await otpCodeFromLog(ctx, phone, Math.max(0, mark - 2000));
  if (!code) code = (await ctx.api.get(`/v1/auth/dev/last-code?phone=${phone}`)).code as string;
  const verified = await ctx.api.post('/v1/auth/otp/verify', { phone, code }, { token: '' });
  return { ...verified, expiresInSec: reqRes.expiresInSec };
}

/** Pay a mock-gateway redirect like a browser: open the pay page, click «pay», follow the callback. */
async function payWithMockGateway(ctx: Ctx, redirectUrl: string): Promise<{ resultUrl: string; pageHtmlBytes: number }> {
  const page = await fetch(redirectUrl);
  const html = await page.text();
  if (!page.ok) throw new Error(`mock pay page → ${page.status}: ${html.slice(0, 300)}`);
  const links = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
  const ok = links.find((l) => l.includes('Status=OK'));
  if (!ok) throw new Error(`no «pay» link on the mock gateway page: ${html.slice(0, 500)}`);
  const cb = await fetch(ok, { redirect: 'manual' });
  const location = cb.headers.get('location');
  if (cb.status < 300 || cb.status >= 400 || !location) throw new Error(`callback → ${cb.status} ${await cb.text()}`);
  return { resultUrl: location, pageHtmlBytes: html.length };
}

async function renderAndFetch(ctx: Ctx, key: string, projectId: string, body: Json, frameTimes: number[]): Promise<Json> {
  const t0 = Date.now();
  const started = await ctx.api.request('POST', `/v1/projects/${projectId}/export`, { body, expect: [202] });
  const startedBody = started.body as Json;
  const job = await waitJob(ctx, startedBody.job.id, 15 * 60_000);
  const renderSec = (Date.now() - t0) / 1000;
  if (job.status !== 'succeeded') throw new Error(`render ${key} ${job.status}: ${JSON.stringify(job.error)}`);
  const dl = await ctx.api.get(`/v1/jobs/${job.id}/download`);
  const file = path.join(ctx.out, `render-${key}.mp4`);
  await download(dl.url, file);
  const probe = await probeFile(file);
  const frames: string[] = [];
  for (const t of frameTimes.filter((x) => x < probe.durationSec - 0.1)) {
    const f = path.join(ctx.out, `frame-${key}-${t.toFixed(1)}s.png`);
    await extractFrame(file, t, f);
    frames.push(f);
  }
  ctx.renders[key] = { file, probe, renderSec, jobId: job.id, frames };
  return { job, started: startedBody, probe, renderSec, file, frames, dlUrl: dl.url };
}

// ------------------------------------------------------------------------------------------ steps

export async function stepA(ctx: Ctx): Promise<void> {
  const r = ctx.report;
  const res = await login(ctx, ctx.phone);
  r.check(typeof res.accessToken === 'string' && res.accessToken.length > 20, 'OTP verify returned an access token (code read from the console SMS log line)');
  r.check(res.isNewUser === true, 'first login creates the user');
  ctx.api.token = res.accessToken;
  ctx.userId = res.user.id;
  const me = await ctx.api.get('/v1/users/me');
  r.fact('user', { id: me.user?.id ?? me.id, plan: me.user?.plan ?? me.plan });
  const w = await wallet(ctx);
  r.fact('wallet after signup', w);
  r.check(w.balance > 0, 'signup wallet has the free monthly gift tokens');
  // Refresh rotation works too.
  const refreshed = await ctx.api.post('/v1/auth/refresh', { refreshToken: (res as Json).refreshToken }, { token: '' });
  r.check(typeof refreshed.accessToken === 'string', 'refresh token rotates');
  ctx.api.token = refreshed.accessToken;
}

export async function stepB(ctx: Ctx): Promise<void> {
  const r = ctx.report;
  const t0 = Date.now();
  const asset = await uploadAsset(ctx, ctx.files.clip, 'video', 'video/mp4');
  r.fact('upload', { method: asset.uploadMethod, endpoint: asset.uploadUrlHost, ms: Date.now() - t0 });
  r.check(asset.status === 'ready', `asset is ready after complete (status ${asset.status})`);
  r.check(asset.width === 720 && asset.height === 1280, `probed 720×1280 (got ${asset.width}×${asset.height})`);
  r.check(Math.abs(asset.durationSec - 53) < 0.5, `probed duration ≈ 53 s (got ${asset.durationSec})`);
  r.check(Boolean(asset.thumbnailUrl), 'thumbnail generated');
  const thumb = await fetch(asset.thumbnailUrl);
  r.check(thumb.ok && (thumb.headers.get('content-type') ?? '').startsWith('image/'), 'thumbnail URL serves an image');
  // Range request on the signed local URL (what <video> does).
  const ranged = await fetch(asset.url, { headers: { range: 'bytes=0-1023' } });
  r.check(ranged.status === 206, `signed media URL answers Range with 206 (got ${ranged.status})`);
  ctx.assetId = asset.id;
  const created = await ctx.api.post('/v1/projects', { title: 'آزمون زنده تدوین‌گر', aspect: '9:16', assetId: asset.id });
  ctx.projectId = created.project.id;
  r.fact('project', { id: created.project.id, aspect: created.project.aspect, durationSec: created.doc.duration, tracks: created.doc.tracks.map((t: Json) => t.kind) });
  r.check(created.doc.aspect === '9:16', 'project is 9:16');
  r.check(created.doc.tracks.some((t: Json) => t.clips.some((c: Json) => c.kind === 'video' && c.assetId === asset.id)), 'uploaded video placed on the timeline');
}

export async function stepC(ctx: Ctx): Promise<void> {
  const r = ctx.report;
  const pid = ctx.projectId!;
  // --- transcribe: price first, reserve, settle
  const before = await wallet(ctx);
  const est = await ctx.api.post('/v1/ai/transcribe/estimate', { projectId: pid });
  r.fact('transcribe estimate', est);
  r.check(est.tokens >= 1 && est.sufficient === true, `transcribe price shown before running (${est.tokens} tokens for ${est.seconds} s)`);
  const run = await ctx.api.request('POST', '/v1/ai/transcribe', { body: { projectId: pid }, expect: [202] });
  const job0 = (run.body as Json).job;
  r.check((run.body as Json).reservedTokens === est.tokens, `reserved ${(run.body as Json).reservedTokens} = estimate`);
  const resv = await reservationOf(ctx, job0.id);
  r.check(resv !== null && resv.amount === est.tokens, `reservation row for the job (${JSON.stringify(resv)})`);
  const during = await wallet(ctx);
  r.soft(during.reserved === est.tokens || resv?.status !== 'active', `wallet.reserved while running = ${during.reserved}`);
  const t0 = Date.now();
  const job = await waitJob(ctx, job0.id);
  r.fact('transcribe', { status: job.status, seconds: (Date.now() - t0) / 1000, tokensCharged: job.tokensCharged });
  r.check(job.status === 'succeeded', 'transcription succeeded');
  const settled = await reservationOf(ctx, job0.id);
  r.check(settled?.status === 'settled' && settled.settled_amount === job.tokensCharged, `reservation settled with ${settled?.settled_amount}`);
  const after = await wallet(ctx);
  r.check(after.balance === before.balance - job.tokensCharged && after.reserved === 0, `balance ${before.balance} → ${after.balance}, reserved back to 0`);

  // --- captions on the project (Persian, word-level timestamps)
  let detail = await ctx.api.get(`/v1/projects/${pid}`);
  const segs = detail.doc.captions?.segments ?? [];
  const words = segs.flatMap((s: Json) => s.words);
  r.fact('captions', { segments: segs.length, words: words.length, first: words.slice(0, 6).map((w: Json) => `${w.text}@${w.start}-${w.end}`) });
  r.check(words.length > 20, 'transcript applied as captions');
  r.check(words.every((w: Json) => /[؀-ۿ]/.test(w.text)), 'every word is Persian script');
  r.check(words.every((w: Json) => w.end > w.start), 'word timestamps are ordered');
  const inSilence = words.filter((w: Json) => [[5.4, 7.0], [12.6, 14.2], [19.0, 20.8]].some(([a, b]) => w.start > a! + 0.15 && w.end < b! - 0.15));
  r.check(inSilence.length === 0, 'no words placed inside the silent gaps');

  // --- edit a caption word through the project API (autosave with optimistic concurrency)
  const doc = structuredClone(detail.doc);
  const firstWord = doc.captions.segments[0].words[0];
  const original = firstWord.text;
  firstWord.text = 'سلام';
  const saved = await ctx.api.put(`/v1/projects/${pid}/doc`, { doc, baseVersionId: detail.version.id });
  r.fact('caption edit', { from: original, to: 'سلام', version: saved.version?.id });
  detail = await ctx.api.get(`/v1/projects/${pid}`);
  r.check(detail.doc.captions.segments[0].words[0].text === 'سلام', 'edited word persisted');
  r.check(detail.doc.captions.segments[0].words[0].start === firstWord.start, 'edited word keeps its timing');
  // Stale base version → 409.
  const stale = await ctx.api.request('PUT', `/v1/projects/${pid}/doc`, { body: { doc, baseVersionId: '00000000-0000-0000-0000-000000000000' }, expect: [409, 400, 404] });
  r.soft(stale.status === 409, `stale baseVersionId rejected (${stale.status})`);

  // --- caption style (karaoke) + a motion-text template
  const tplRes = await ctx.api.get('/v1/templates/caption.karaoke');
  r.check(tplRes.template?.id === 'caption.karaoke' || tplRes.template?.meta?.id === 'caption.karaoke', 'karaoke caption style exists');
  const motion = await ctx.api.get('/v1/templates/motion.title');
  const mt = motion.template;
  const paramDefs: Json[] = mt.params ?? mt.meta?.params ?? [];
  const params: Record<string, string | number | boolean> = {};
  const keys = new Set(paramDefs.map((p) => p.key));
  if (keys.has('title')) params.title = 'تدوین‌گر';
  if (keys.has('subtitle')) params.subtitle = 'ویرایش ویدیو با هوش مصنوعی';
  const pos = paramDefs.find((p) => p.key === 'position');
  if (pos?.options?.some((o: Json) => o.value === 'top')) params.position = 'top';
  const textDef = keys.has('title') ? { key: 'title' } : paramDefs.find((p) => p.type === 'text');
  const doc2 = structuredClone(detail.doc);
  doc2.captions.styleId = 'caption.karaoke';
  doc2.tracks.push({ id: 'trk-motion', kind: 'motion', clips: [{ id: 'clip-title', kind: 'motion', start: 0.6, duration: 4.4, templateId: 'motion.title', params }] });
  await ctx.api.put(`/v1/projects/${pid}/doc`, { doc: doc2, baseVersionId: detail.version.id });
  detail = await ctx.api.get(`/v1/projects/${pid}`);
  r.check(detail.doc.captions.styleId === 'caption.karaoke', 'caption style = karaoke');
  r.check(detail.doc.tracks.some((t: Json) => t.kind === 'motion'), `motion template added (${textDef ? `${textDef.key}=«${params[textDef.key]}»` : 'defaults'})`);

  // --- silence cut
  const scBefore = await wallet(ctx);
  const scEst = await ctx.api.post('/v1/ai/silence_cut/estimate', { projectId: pid });
  r.check(scEst.tokens >= 1, `silence cut price shown (${scEst.tokens})`);
  const sc = await ctx.api.request('POST', '/v1/ai/silence_cut', { body: { projectId: pid }, expect: [202] });
  const scJob = await waitJob(ctx, (sc.body as Json).job.id);
  r.check(scJob.status === 'succeeded', `silence cut succeeded (${scJob.status} ${JSON.stringify(scJob.error)})`);
  const scRes = await reservationOf(ctx, scJob.id);
  r.check(scRes?.status === 'settled', 'silence-cut reservation settled');
  const scAfter = await wallet(ctx);
  r.check(scAfter.balance === scBefore.balance - scJob.tokensCharged, `silence cut charged ${scJob.tokensCharged}`);
  detail = await ctx.api.get(`/v1/projects/${pid}`);
  const cuts: { start: number; end: number }[] = detail.doc.cuts ?? [];
  const removed = cuts.reduce((s, c) => s + c.end - c.start, 0);
  r.fact('cuts', { count: cuts.length, removedSec: Math.round(removed * 100) / 100, ranges: cuts.map((c) => `${c.start}-${c.end}`) });
  r.check(cuts.length >= 7, `silence cut found the gaps (${cuts.length} cuts)`);
  r.check(removed > 8 && removed < 14, `removed ${removed.toFixed(2)} s (synthetic clip has 14.4 s of silence, minus padding)`);
  r.check(detail.doc.captions.segments[0].words[0].text === 'سلام' && detail.doc.captions.styleId === 'caption.karaoke', 'silence cut kept the caption edit and style');
  ctx.extra.cutDoc = detail.doc;
  ctx.extra.expectedOutSec = detail.doc.duration - removed;
}

export async function stepD(ctx: Ctx): Promise<void> {
  const r = ctx.report;
  const pid = ctx.projectId!;
  const doc = ctx.extra.cutDoc as Json;
  const times = [...new Set([0.3, 2.5, ...captionFrameTimes(doc, 6)])].sort((a, b) => a - b);
  const expected = ctx.extra.expectedOutSec as number;

  // --- free plan 720p (watermarked)
  const q720 = await ctx.api.get(`/v1/projects/${pid}/export/estimate?quality=720p`);
  r.fact('720p quote', q720);
  r.check(q720.watermark === true && q720.tokens === 0, 'free 720p is free and watermarked');
  r.check(Math.abs(q720.durationSec - expected) < 0.5, `quote uses the cut length (${q720.durationSec} s ≈ ${expected.toFixed(2)} s)`);
  const q1080 = await ctx.api.get(`/v1/projects/${pid}/export/estimate?quality=1080p`);
  r.fact('1080p quote (free plan)', q1080);
  const noPay = await ctx.api.request('POST', `/v1/projects/${pid}/export`, { body: { quality: '1080p' }, expect: [409, 402, 403] });
  r.check([409, 402, 403].includes(noPay.status), `1080p without paying is refused (${noPay.status} ${(noPay.body as Json)?.error?.code})`);

  const free = await renderAndFetch(ctx, 'free-720p', pid, { quality: '720p' }, times);
  r.fact('free 720p render', { seconds: free.renderSec, bytes: free.probe.sizeBytes, probe: free.probe, watermark: free.started.watermark });
  r.check(free.started.watermark === true, 'render job marked watermark=true');
  r.check(free.probe.video?.width === 720 && free.probe.video.height === 1280, `720×1280 (got ${free.probe.video?.width}×${free.probe.video?.height})`);
  r.check(Math.abs(free.probe.durationSec - expected) < 1.0, `duration ${free.probe.durationSec.toFixed(2)} s ≈ cut timeline ${expected.toFixed(2)} s`);
  r.check(free.probe.audio !== null, `audio track present (${free.probe.audio?.codec})`);
  const vol = await meanVolumeDb(free.file);
  r.check(vol !== null && vol > -45, `audio is not silent (mean ${vol} dB)`);
  const corner = (key: string) => Promise.all(ctx.renders[key]!.frames.map(watermarkCornerEdges));
  const wmFree = await corner('free-720p');
  r.fact('watermark corner edge energy (720p)', wmFree);
  r.check(wmFree.every((d) => d > 2), 'watermark present in the top-left corner of every free 720p frame');
  await contactSheet(free.file, times.filter((t) => t < free.probe.durationSec - 0.1).slice(0, 6), path.join(ctx.out, 'sheet-free-720p.png'));

  // --- top up through the mock gateway (full callback flow + invoice)
  const before = await wallet(ctx);
  const pk = (await ctx.api.get('/v1/wallet/packages')).items as Json[];
  const pack = [...pk].sort((a, b) => a.tokens - b.tokens).find((p) => p.tokens >= 150) ?? pk.at(-1);
  const start = await ctx.api.post('/v1/wallet/purchase', { packageId: pack.id });
  r.fact('checkout', { package: pack.nameFa, tokens: pack.tokens, amountRial: start.amountRial, vatRial: start.vatRial });
  const pay = await payWithMockGateway(ctx, start.redirectUrl);
  const result = new URL(pay.resultUrl);
  r.fact('callback redirect', `${result.pathname}${result.search}`);
  r.check(result.pathname === '/billing/result' && result.searchParams.get('status') === 'paid', 'callback redirects the browser to /billing/result?status=paid');
  const payment = await ctx.api.get(`/v1/payments/${start.paymentId}`);
  r.check(payment.status === 'paid' && Boolean(payment.refId), `payment paid (refId ${payment.refId})`);
  r.check(Boolean(payment.invoiceId), 'invoice issued');
  const inv = await ctx.api.get(`/v1/invoices/${payment.invoiceId}`);
  const invoice = inv.invoice ?? inv;
  r.fact('invoice', { number: invoice.number, subtotalRial: invoice.subtotalRial, vatRial: invoice.vatRial, totalRial: invoice.totalRial });
  r.check(invoice.totalRial === start.amountRial && invoice.vatRial > 0, 'invoice total = paid amount, VAT included');
  const link = await ctx.api.get(`/v1/invoices/${payment.invoiceId}/link`);
  const invHtml = await (await fetch(link.url)).text();
  r.check(invHtml.includes('dir="rtl"') && invHtml.includes(toPersianDigits(String(invoice.number))), `printable RTL invoice HTML (number ${toPersianDigits(String(invoice.number))}) opens from the signed link`);
  // Replaying the callback must not credit twice.
  const replay = await fetch(`${ctx.stack.apiUrl}/v1/payments/callback?Authority=${encodeURIComponent(new URL(start.redirectUrl).searchParams.get('authority')!)}&Status=OK&format=json`);
  const replayBody = (await replay.json()) as Json;
  r.check(replayBody.status === 'already_paid', `replayed callback is idempotent (${replayBody.status})`);
  const after = await wallet(ctx);
  r.check(after.balance === before.balance + pack.tokens, `wallet ${before.balance} → ${after.balance} (+${pack.tokens})`);

  // --- 1080p with credit
  const q = await ctx.api.get(`/v1/projects/${pid}/export/estimate?quality=1080p`);
  r.fact('1080p quote (with credit)', q);
  r.check(q.watermark === false && q.tokens >= 1, `1080p costs ${q.tokens} token(s), no watermark`);
  const w0 = await wallet(ctx);
  const hd = await renderAndFetch(ctx, 'hd-1080p', pid, { quality: '1080p', payWithTokens: true }, times);
  r.fact('1080p render', { seconds: hd.renderSec, bytes: hd.probe.sizeBytes, probe: hd.probe, reserved: hd.started.reservedTokens, charged: hd.job.tokensCharged });
  r.check(hd.started.watermark === false, 'render job marked watermark=false');
  r.check(hd.probe.video?.width === 1080 && hd.probe.video.height === 1920, `1080×1920 (got ${hd.probe.video?.width}×${hd.probe.video?.height})`);
  r.check(Math.abs(hd.probe.durationSec - expected) < 1.0, `duration ${hd.probe.durationSec.toFixed(2)} s`);
  r.check(hd.probe.audio !== null, 'audio track present');
  const hdRes = await reservationOf(ctx, hd.job.id);
  r.check(hdRes?.status === 'settled' && hd.job.tokensCharged === q.tokens, `HD tokens reserved and settled (${hdRes?.settled_amount})`);
  const w1 = await wallet(ctx);
  r.check(w1.balance === w0.balance - q.tokens, `wallet ${w0.balance} → ${w1.balance}`);
  const wmHd = await corner('hd-1080p');
  r.fact('watermark corner edge energy (1080p)', wmHd);
  r.check(wmHd.every((d) => d < 1), 'no watermark on the paid 1080p render (smooth corner)');
  await contactSheet(hd.file, times.filter((t) => t < hd.probe.durationSec - 0.1).slice(0, 6), path.join(ctx.out, 'sheet-hd-1080p.png'));
}

interface AiRun {
  op: string;
  body: Json;
  /** Expected final status (default succeeded). */
  expectStatus?: 'succeeded' | 'failed';
  check?: (job: Json) => Promise<void> | void;
  confirm?: boolean;
  teamId?: string;
}

async function runAi(ctx: Ctx, spec: AiRun): Promise<Json> {
  const r = ctx.report;
  const w0 = await wallet(ctx);
  const est = await ctx.api.post(`/v1/ai/${spec.op}/estimate`, spec.body);
  const t0 = Date.now();
  const created = await ctx.api.request('POST', `/v1/ai/${spec.op}`, { body: spec.body, expect: [202] });
  const cb = created.body as Json;
  let job = await waitJob(ctx, cb.job.id, 10 * 60_000);
  let reserved = cb.reservedTokens as number;
  let previewCharged = 0;
  if (spec.confirm) {
    // A generated preview (no start image) is charged like one image_gen; the estimate shows its
    // price up front, the API holds it with the job and the worker settles it before parking.
    const previewTokens = (est.previewTokens as number | undefined) ?? 0;
    r.check(job.status === 'awaiting_confirmation' && reserved === previewTokens, `${spec.op}: preview ready, awaiting confirmation, only the shown preview price (${previewTokens}) held`);
    r.check(Boolean(job.output?.previewUrl ?? job.output?.preview ?? job.output), `${spec.op}: preview output present (${Object.keys(job.output ?? {}).join(',')})`);
    const previewResv = await reservationOf(ctx, job.id);
    const wMid = await wallet(ctx);
    r.check(
      wMid.balance === w0.balance - previewTokens && wMid.reserved === w0.reserved && (previewTokens === 0 || previewResv?.status === 'settled'),
      `${spec.op}: preview charged ${previewTokens} (wallet ${w0.balance} → ${wMid.balance}), clip not reserved yet`,
    );
    previewCharged = previewTokens;
    const conf = await ctx.api.post(`/v1/jobs/${job.id}/confirm`, {});
    reserved = conf.reservedTokens;
    r.check(reserved === est.tokens, `${spec.op}: confirm reserved ${reserved} = estimate ${est.tokens}`);
    job = await waitJob(ctx, job.id, 10 * 60_000);
  }
  const seconds = (Date.now() - t0) / 1000;
  const resv = await reservationOf(ctx, job.id);
  const w1 = await wallet(ctx);
  const expected = spec.expectStatus ?? 'succeeded';
  const row = { op: spec.op, status: job.status, estimate: est.tokens, reserved, charged: job.tokensCharged, ...(previewCharged ? { previewCharged } : {}), reservation: resv?.status, wallet: `${w0.balance}→${w1.balance}`, seconds: Math.round(seconds * 10) / 10 };
  (ctx.extra.aiRows as Json[]).push(row);
  r.fact(spec.op, row);
  r.check(job.status === expected, `${spec.op}: ${job.status}${job.error ? ` (${job.error.code}: ${job.error.messageFa})` : ''}`);
  r.check(reserved === est.tokens && est.tokens > 0, `${spec.op}: price ${est.tokens} shown before, ${reserved} reserved`);
  if (expected === 'succeeded') {
    r.check(resv?.status === 'settled' && job.tokensCharged <= reserved && job.tokensCharged > 0, `${spec.op}: settled ${job.tokensCharged} ≤ reserved`);
    r.check(w1.balance === w0.balance - previewCharged - job.tokensCharged && w1.reserved === w0.reserved, `${spec.op}: wallet −${previewCharged ? `${previewCharged} (preview) −` : ''}${job.tokensCharged}`);
    await spec.check?.(job);
  } else {
    r.check(resv?.status === 'released', `${spec.op}: reservation released (refund)`);
    r.check(w1.balance === w0.balance && w1.available === w0.available && job.tokensCharged === 0, `${spec.op}: wallet unchanged (${w0.balance} → ${w1.balance})`);
  }
  return job;
}

/** Buy the smallest package that covers `tokens` when the wallet has less available (steps run alone). */
async function ensureTokens(ctx: Ctx, tokens: number): Promise<void> {
  const w = await wallet(ctx);
  if (w.available >= tokens) return;
  const pk = (await ctx.api.get('/v1/wallet/packages')).items as Json[];
  const pack = [...pk].sort((a, b) => a.tokens - b.tokens).find((p) => p.tokens >= tokens - w.available) ?? pk.at(-1);
  const start = await ctx.api.post('/v1/wallet/purchase', { packageId: pack.id });
  await payWithMockGateway(ctx, start.redirectUrl);
  ctx.report.fact('extra top-up', { package: pack.nameFa, tokens: pack.tokens });
}

export async function stepE(ctx: Ctx): Promise<void> {
  const r = ctx.report;
  const pid = ctx.projectId!;
  ctx.extra.aiRows = [];
  await ensureTokens(ctx, 100);
  const voices = (await ctx.api.get('/v1/ai/voices?language=fa')).voices as Json[];
  r.fact('voices (fa)', voices.map((v) => `${v.id}${v.default ? '*' : ''}`));
  r.check(voices.length > 0, 'voice list for the picker');
  const voice = voices.find((v) => !v.default)?.id ?? voices[0]!.id;
  const badVoice = await ctx.api.request('POST', '/v1/ai/tts', { body: { text: 'سلام', voice: 'no-such-voice' }, expect: [400] });
  r.check(/[؀-ۿ]/.test((badVoice.body as Json).error.messageFa), 'unknown voice → 400 with a Persian message');

  const copy = await ctx.api.post(`/v1/projects/${pid}/duplicate`, { title: 'نسخهٔ ترجمه' });
  const copyId = copy.project.id as string;
  const img = await uploadAsset(ctx, ctx.files.productImage, 'image', 'image/png');
  const hits0 = ctx.fixtures.hits.length;
  const failures: string[] = [];
  const attempt = async (spec: AiRun) => {
    try {
      return await runAi(ctx, spec);
    } catch (err) {
      failures.push(`${spec.op}: ${(err as Error).message.split('\n')[0]}`);
      return null;
    }
  };
  const outputs: Record<string, Json> = {};
  outputs.tts = await attempt({
    op: 'tts',
    body: { text: 'سلام دوستان، به تدوین‌گر خوش آمدید. امروز با هم یک ویدیوی کوتاه می‌سازیم.', language: 'fa', voice, projectId: pid },
    check: async (job) => {
      const out = job.output;
      r.check(Boolean(out?.assetId) && out.durationSec > 1, `tts audio asset ${out?.assetId} (${out?.durationSec} s, voice ${out?.voice ?? voice})`);
    },
  });
  outputs.director = await attempt({
    op: 'director',
    body: { prompt: 'یک ویدیوی معرفی ۲۰ ثانیه‌ای برای یک کافهٔ دنج در شیراز با لحن صمیمی', aspect: '9:16', targetDurationSec: 20 },
    check: (job) => r.check(Boolean(job.output?.projectId), `director created project ${job.output?.projectId}`),
  });
  outputs.t2v_text = await attempt({
    op: 'text_to_video',
    body: { prompt: 'معرفی سه نکته برای خواب بهتر در شب‌های امتحان', targetDurationSec: 20 },
    check: (job) => r.check(Boolean(job.output?.projectId), `text_to_video (text) → project ${job.output?.projectId}`),
  });
  outputs.t2v_link = await attempt({
    op: 'text_to_video',
    body: { productUrl: ctx.fixtures.productUrl, targetDurationSec: 20 },
    check: (job) => {
      r.check(Boolean(job.output?.projectId), `text_to_video (product link) → project ${job.output?.projectId}`);
      r.check(ctx.fixtures.hits.slice(hits0).some((h) => h.startsWith('/product/')), `worker fetched the product page (${ctx.fixtures.hits.slice(hits0).join(', ')})`);
    },
  });
  outputs.long_to_shorts = await attempt({
    op: 'long_to_shorts',
    body: { assetId: ctx.assetId, count: 2, targetDurationSec: 15 },
    check: (job) => r.check((job.output?.shorts?.length ?? 0) >= 1, `long_to_shorts made ${job.output?.shorts?.length} shorts`),
  });
  outputs.translate = await attempt({
    op: 'translate',
    body: { projectId: copyId, targetLanguage: 'en' },
    check: async () => {
      const d = await ctx.api.get(`/v1/projects/${copyId}`);
      const w = d.doc.captions?.segments?.[0]?.words?.map((x: Json) => x.text).join(' ') ?? '';
      r.check(/[A-Za-z]/.test(w) && !/[؀-ۿ]/.test(w), `captions translated to English («${w.slice(0, 60)}»)`);
    },
  });
  outputs.dub = await attempt({
    op: 'dub',
    body: { projectId: copyId, targetLanguage: 'en' },
    check: (job) => r.check(Boolean(job.output?.assetId ?? job.output?.audioAssetId), `dub audio ${JSON.stringify(job.output).slice(0, 160)}`),
  });
  outputs.image_gen = await attempt({
    op: 'image_gen',
    body: { prompt: 'پوستر مینیمال برای جشن یلدا با انار و هندوانه', aspect: '1:1', count: 1 },
    check: (job) => r.check((job.output?.assetIds?.length ?? job.output?.images?.length ?? 0) >= 1, `image_gen ${JSON.stringify(job.output).slice(0, 160)}`),
  });
  outputs.bg_remove = await attempt({
    op: 'bg_remove',
    body: { assetId: img.id },
    check: (job) => r.check(Boolean(job.output?.assetId), `bg_remove → asset ${job.output?.assetId}`),
  });
  outputs.cover = await attempt({
    op: 'cover',
    body: { title: 'آزمون زنده تدوین‌گر', subtitle: 'ویرایش ویدیو با هوش مصنوعی', projectId: pid, assetId: ctx.assetId },
    check: (job) => r.check(Boolean(job.output?.assetId), `cover → asset ${job.output?.assetId}`),
  });
  outputs.video_gen = await attempt({
    op: 'video_gen',
    body: { prompt: 'نمای آهسته از بخار چای روی میز چوبی کنار پنجره', durationSec: 5, projectId: pid },
    confirm: true,
    check: (job) => r.check(Boolean(job.output?.assetId), `video_gen → asset ${job.output?.assetId}`),
  });
  // Forced failure: silence cut on a video without audio → final failure → refund.
  const silent = await uploadAsset(ctx, ctx.files.silentClip, 'video', 'video/mp4');
  outputs.failure = await attempt({ op: 'silence_cut', body: { assetId: silent.id }, expectStatus: 'failed' });
  // Provider-level failure: speech-to-text on a file without an audio stream (mock STT cannot decode it).
  const pre = await ctx.api.request('POST', '/v1/ai/transcribe/estimate', { body: { assetId: silent.id }, expect: [200, 400, 409, 415, 422] });
  if (pre.status === 200) outputs.failure_stt = await attempt({ op: 'transcribe', body: { assetId: silent.id, applyToProject: false }, expectStatus: 'failed' });
  else r.fact('transcribe of a silent file', `refused before reserving: ${pre.status} ${(pre.body as Json).error?.code}`);
  // A PNG with a valid signature but cut-off image data: refused at upload (before this fix it was
  // stored as "ready" with no size and only failed later in the provider, after reserving tokens).
  const corrupt = path.join(ctx.out, 'input-corrupt.png');
  await writeFile(corrupt, (await readFile(ctx.files.productImage)).subarray(0, 120));
  const bad = await uploadAsset(ctx, corrupt, 'image', 'image/png').then(
    (a) => ({ ok: true as const, a }),
    (err: unknown) => ({ ok: false as const, err }),
  );
  if (bad.ok) outputs.failure_provider = await attempt({ op: 'bg_remove', body: { assetId: bad.a.id }, expectStatus: 'failed' });
  else r.check(bad.err instanceof ApiError && bad.err.status === 422 && bad.err.code === 'MEDIA_UNREADABLE', `truncated PNG refused at upload (${(bad.err as Error).message.slice(0, 120)})`);
  // A generated project must be exportable as-is: render the product-link video (720p, free plan).
  const genPid = outputs.t2v_link?.output?.projectId as string | undefined;
  if (genPid) {
    const gen = await ctx.api.get(`/v1/projects/${genPid}`);
    const q = await ctx.api.get(`/v1/projects/${genPid}/export/estimate?quality=720p`);
    const res = await renderAndFetch(ctx, 't2v-product', genPid, { quality: '720p' }, [1.5, q.durationSec / 2, Math.max(1, q.durationSec - 1.5)]);
    r.fact('product video render', { seconds: res.renderSec, bytes: res.probe.sizeBytes, durationSec: res.probe.durationSec, tracks: gen.doc.tracks.map((t: Json) => `${t.kind}:${t.clips.length}`), captions: gen.doc.captions?.segments?.length ?? 0 });
    r.check(res.probe.video?.width === 720 && res.probe.video.height === 1280, 'product video renders at 720×1280');
    r.check(Math.abs(res.probe.durationSec - q.durationSec) < 1, `product video duration ${res.probe.durationSec.toFixed(2)} ≈ ${q.durationSec} s`);
    r.check(res.probe.audio !== null, 'product video has the voice-over audio');
  }
  ctx.extra.aiOutputs = Object.fromEntries(Object.entries(outputs).map(([k, v]) => [k, v ? { id: v.id, status: v.status, output: v.output } : null]));
  await writeFile(path.join(ctx.out, 'ai-outputs.json'), JSON.stringify(ctx.extra.aiOutputs, null, 2));
  // Save a couple of AI images for the report.
  for (const [k, field] of [['cover', 'assetId'], ['bg_remove', 'assetId']] as const) {
    const id = outputs[k]?.output?.[field];
    if (!id) continue;
    const a = await ctx.api.get(`/v1/assets/${id}`).catch(() => null);
    if (a?.asset?.url) await download(a.asset.url, path.join(ctx.out, `ai-${k}.${a.asset.mime.includes('png') ? 'png' : 'jpg'}`)).catch(() => 0);
  }
  r.check(failures.length === 0, `all AI ops behaved as expected${failures.length ? `: ${failures.join(' | ')}` : ''}`);
}

export async function stepF(ctx: Ctx): Promise<void> {
  const r = ctx.report;
  const team = (await ctx.api.post('/v1/teams', { name: 'استودیو آزمون' })).team;
  const teamId = team.id as string;
  const denied = await ctx.api.request('POST', '/v1/apikeys', { body: { name: 'before plan' }, teamId, expect: [403, 402] });
  r.check((denied.body as Json).error.code === 'PLAN_REQUIRED', 'API keys need the business plan');
  const sub = await ctx.api.post('/v1/billing/subscribe', { planId: 'business', period: 'monthly' }, { teamId });
  r.fact('business subscription checkout', { amountRial: sub.amountRial });
  const pay = await payWithMockGateway(ctx, sub.redirectUrl);
  r.check(new URL(pay.resultUrl).searchParams.get('status') === 'paid', 'business plan paid through the mock gateway');
  const ent = await ctx.api.get('/v1/billing/entitlements', { teamId });
  r.fact('team entitlements', { plan: ent.plan ?? ent.planId, apiAccess: ent.entitlements?.apiAccess });
  const tw = await wallet(ctx, teamId);
  r.fact('team wallet', tw);
  const key = await ctx.api.post('/v1/apikeys', { name: 'e2e-live' }, { teamId });
  const apiKey = (key.key ?? key.apiKey ?? key.secret ?? key.plaintext) as string;
  const keyId = (key.apiKey?.id ?? key.id ?? key.item?.id) as string;
  r.check(typeof apiKey === 'string' && apiKey.length > 20, `API key created (${String(apiKey).slice(0, 10)}…)`);
  const secret = (await ctx.api.get(`/v1/apikeys/${keyId}/webhook-secret`, { teamId })).webhookSecret as string;
  const pub = new Client(ctx.stack.apiUrl);
  const tpls = (await pub.get('/v1/public/templates?aspect=9:16', { apiKey })).items as Json[];
  r.fact('public templates (9:16)', tpls.length);
  const tpl = tpls.find((t) => t.kind === 'scene') ?? tpls[0];
  r.check(Boolean(tpl), `template for the API render: ${tpl?.id}`);
  const idem = `e2e-live-${Date.now()}`;
  const t0 = Date.now();
  const created = await pub.request('POST', '/v1/public/renders', {
    apiKey,
    headers: { 'idempotency-key': idem },
    body: { templateId: tpl.id, quality: '720p', durationSec: 6, callbackUrl: ctx.fixtures.webhookUrl, externalId: 'order-1404-001' },
    expect: [202],
  });
  const render = created.body as Json;
  r.fact('public render', { id: render.id, status: render.status, statusUrl: render.statusUrl });
  const replay = await pub.request('POST', '/v1/public/renders', {
    apiKey,
    headers: { 'idempotency-key': idem },
    body: { templateId: tpl.id, quality: '720p', durationSec: 6, callbackUrl: ctx.fixtures.webhookUrl, externalId: 'order-1404-001' },
    expect: [200, 202],
  });
  r.check(replay.status === 200 && (replay.body as Json).id === render.id, 'Idempotency-Key replay returns the same render');
  let status: Json;
  for (;;) {
    status = await pub.get(`/v1/public/renders/${render.id}`, { apiKey });
    if (['succeeded', 'failed', 'canceled'].includes(status.status)) break;
    if (Date.now() - t0 > 10 * 60_000) throw new Error('public render timed out');
    await sleep(1000);
  }
  const renderSec = (Date.now() - t0) / 1000;
  r.check(status.status === 'succeeded', `public render ${status.status}`);
  const until = Date.now() + 60_000;
  while (!ctx.fixtures.deliveries.length && Date.now() < until) await sleep(300);
  const d = ctx.fixtures.deliveries[0];
  r.check(Boolean(d), 'webhook delivered to the local receiver');
  const sigHeader = d!.headers['x-tadvingari-signature'] as string | undefined;
  r.check(verifyTadvSignature(secret, sigHeader, d!.rawBody), 'X-Tadvingari-Signature verifies with the key webhook secret');
  r.check(!verifyTadvSignature(`${secret}x`, sigHeader, d!.rawBody), 'signature does not verify with a wrong secret');
  const payload = JSON.parse(d!.rawBody) as Json;
  r.fact('webhook', { type: payload.type, headers: Object.keys(d!.headers).filter((h) => h.startsWith('x-')), msAfterPost: d!.receivedAt - t0 });
  r.check(payload.type === 'render.succeeded', `event type ${payload.type}`);
  r.check(payload.data?.id === render.id && payload.data?.status === 'succeeded', 'webhook names the render and its final status');
  const dlUrl = payload.data?.output?.downloadUrl;
  r.check(typeof dlUrl === 'string', 'webhook carries a signed download URL');
  r.check(typeof status.output?.downloadUrl === 'string', 'status endpoint also returns a download URL');
  const file = path.join(ctx.out, 'render-public-api.mp4');
  const bytes = await download(dlUrl, file);
  const probe = await probeFile(file);
  r.fact('public render output', { seconds: renderSec, bytes, probe });
  r.check(probe.video?.width === 1280 || probe.video?.height === 1280, `720p output (${probe.video?.width}×${probe.video?.height})`);
  r.check(Math.abs(probe.durationSec - 6) < 0.6, `duration ≈ 6 s (${probe.durationSec})`);
  const f = path.join(ctx.out, 'frame-public-api-3.0s.png');
  await extractFrame(file, 3, f);
  ctx.renders['public-api'] = { file, probe, renderSec, jobId: render.id, frames: [f] };
}

/** Keep only the first `seconds` of the uncut timeline (short aspect renders). */
export function trimDoc(doc: Json, seconds: number): Json {
  const d = structuredClone(doc);
  d.duration = Math.min(d.duration, seconds);
  d.cuts = (d.cuts ?? []).filter((c: Json) => c.start < seconds).map((c: Json) => ({ start: c.start, end: Math.min(c.end, seconds) }));
  for (const t of d.tracks) {
    t.clips = t.clips.filter((c: Json) => c.start < seconds).map((c: Json) => ({ ...c, duration: Math.min(c.duration, seconds - c.start) }));
  }
  if (d.captions) d.captions.segments = d.captions.segments.filter((s: Json) => s.end <= seconds);
  return d;
}

export async function stepG(ctx: Ctx): Promise<void> {
  const r = ctx.report;
  for (const aspect of ['1:1', '16:9'] as const) {
    const copy = await ctx.api.post(`/v1/projects/${ctx.projectId}/duplicate`, { title: `نسخهٔ ${aspect}` });
    const pid = copy.project.id as string;
    const changed = await ctx.api.post(`/v1/projects/${pid}/aspect`, { aspect, baseVersionId: copy.version?.id ?? null });
    r.fact(`relayout ${aspect}`, { changed: changed.changed, warnings: changed.warnings?.length ?? 0 });
    const short = trimDoc(changed.doc, 13);
    await ctx.api.put(`/v1/projects/${pid}/doc`, { doc: short, baseVersionId: changed.version.id });
    const key = `aspect-${aspect.replace(':', 'x')}`;
    const expected = short.duration - (short.cuts ?? []).reduce((s: number, c: Json) => s + c.end - c.start, 0);
    const res = await renderAndFetch(ctx, key, pid, { quality: '720p' }, [1.0, ...captionFrameTimes(short, 3)]);
    const [w, h] = aspect === '1:1' ? [720, 720] : [1280, 720];
    r.fact(`${aspect} render`, { seconds: res.renderSec, bytes: res.probe.sizeBytes, size: `${res.probe.video?.width}×${res.probe.video?.height}`, durationSec: res.probe.durationSec });
    r.check(res.probe.video?.width === w && res.probe.video.height === h, `${aspect}: ${w}×${h}`);
    r.check(Math.abs(res.probe.durationSec - expected) < 1, `${aspect}: duration ${res.probe.durationSec.toFixed(2)} ≈ ${expected.toFixed(2)} s`);
    r.check(res.probe.audio !== null, `${aspect}: audio present`);
  }
}

export async function copyDemo(ctx: Ctx, demoDir: string, maxBytes: number, reencode: (src: string, dst: string, max: number) => Promise<number>): Promise<Json> {
  await mkdir(demoDir, { recursive: true });
  const hd = ctx.renders['hd-1080p'];
  if (!hd) throw new Error('no 1080p render to save');
  const dst = path.join(demoDir, 'tadvingari-demo-1080p.mp4');
  let crf: number | null = null;
  if (hd.probe.sizeBytes <= maxBytes) await copyFile(hd.file, dst);
  else crf = await reencode(hd.file, dst, maxBytes);
  const probe = await probeFile(dst);
  return { file: dst, bytes: probe.sizeBytes, crf, probe };
}
