import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@tadvingari/db';
import { probe } from '@tadvingari/renderer';
import type { ProjectDoc } from '@tadvingari/shared';
import { transcriptPauses } from '../src/processors/silence_cut';
import { dubSlot, mapTimelineRangesToMedia } from '../src/lib/timeline';
import {
  assetPath,
  assetRow,
  balanceOf,
  createHarness,
  createJob,
  createUser,
  createUserProject,
  makeVideo,
  reservationRow,
  run,
  uploadAsset,
  type Harness,
  type TestUser,
} from './helpers';

let h: Harness;
let user: TestUser;
let videoId: string;
let projectId: string;
const VIDEO_SEC = 12;
/** Tone silent in these ranges (speech stand-in for the mock STT's voice-activity detection). */
const SILENCES: [number, number][] = [
  [3, 5],
  [8, 9.5],
];

function projectDoc(assetId: string): ProjectDoc {
  return {
    schemaVersion: 1,
    aspect: '16:9',
    fps: 30,
    duration: VIDEO_SEC,
    background: '#000000',
    tracks: [
      {
        id: 'trk-v',
        kind: 'video',
        clips: [
          { id: 'clip-v', kind: 'video', assetId, start: 0, duration: VIDEO_SEC, mediaStart: 0, speed: 1, volume: 1, fit: 'cover', transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 } },
        ],
      },
    ],
  };
}

async function currentDoc(id: string): Promise<{ versionId: string; doc: ProjectDoc }> {
  const [p] = await h.tdb.db.select().from(schema.projects).where(eq(schema.projects.id, id));
  const [v] = await h.tdb.db.select().from(schema.projectVersions).where(eq(schema.projectVersions.id, p!.currentVersionId!));
  return { versionId: v!.id, doc: v!.doc as ProjectDoc };
}

beforeAll(async () => {
  h = await createHarness('wmedia');
  user = await createUser(h, { tokens: 200 });
  const file = await makeVideo(h, 'speech', VIDEO_SEC, SILENCES);
  videoId = (await uploadAsset(h, user, file, 'video', 'video/mp4')).id;
  projectId = (await createUserProject(h, user, projectDoc(videoId))).projectId;
});

afterAll(async () => {
  await h?.close();
});

describe('transcribe', () => {
  it('transcribes real audio, saves the transcript, adds captions as a new version and settles per started minute', async () => {
    const before = await balanceOf(h, user.walletId);
    const job = await createJob(h, user, 'transcribe', { assetId: videoId, projectId, language: 'fa', applyToProject: true }, { estimate: { seconds: VIDEO_SEC } });
    expect(job.reserved).toBe(1);
    const res = await run(h, job.payload);
    expect(res.outcome).toBe('succeeded');
    expect(res.row.status).toBe('succeeded');
    expect(res.row.tokensCharged).toBe(1);
    expect(res.row.provider).toBeTruthy();
    const out = res.row.output as { transcriptId: string; segments: { start: number; end: number; words: { text: string }[] }[]; versionId: string; durationSec: number };
    expect(out.segments.length).toBeGreaterThan(0);
    expect(out.durationSec).toBeGreaterThan(VIDEO_SEC - 0.5);
    // Speech (tone) only outside the silent ranges.
    for (const s of out.segments) for (const [a, b] of SILENCES) expect(s.start >= b - 0.35 || s.end <= a + 0.35).toBe(true);
    const [t] = await h.tdb.db.select().from(schema.transcripts).where(eq(schema.transcripts.id, out.transcriptId));
    expect(t!.assetId).toBe(videoId);
    expect(t!.wordCount).toBeGreaterThan(0);
    const { versionId, doc } = await currentDoc(projectId);
    expect(versionId).toBe(out.versionId);
    expect(doc.captions?.segments.length).toBe(out.segments.length);
    expect(doc.captions?.enabled).toBe(true);
    const r = await reservationRow(h, job.reservationId!);
    expect(r.status).toBe('settled');
    expect(r.settledAmount).toBe(1);
    const after = await balanceOf(h, user.walletId);
    expect(after.balance).toBe(before.balance - 1);
    expect(after.reserved).toBe(before.reserved);
  });

  it('fails without retry and refunds the reservation for media without audio', async () => {
    const silent = await (await import('@tadvingari/renderer')).synthTestVideo(`${h.dir}/noaudio.mp4`, { durationSec: 2, toneHz: 0 });
    const asset = await uploadAsset(h, user, silent, 'video', 'video/mp4');
    const before = await balanceOf(h, user.walletId);
    const job = await createJob(h, user, 'transcribe', { assetId: asset.id, language: 'fa' }, { estimate: { seconds: 2 } });
    const res = await run(h, job.payload, 3);
    expect(res.outcome).toBe('threw');
    expect(res.row.status).toBe('failed');
    expect((res.row.error as { code: string }).code).toBe('UNSUPPORTED_MEDIA');
    expect((await reservationRow(h, job.reservationId!)).status).toBe('released');
    const after = await balanceOf(h, user.walletId);
    expect(after.balance).toBe(before.balance);
    expect(after.reserved).toBe(before.reserved);
    expect(after.available).toBe(before.available);
  });
});

describe('silence_cut', () => {
  it('finds the silent ranges and writes them as non-destructive cuts on a new version', async () => {
    const job = await createJob(h, user, 'silence_cut', { assetId: videoId, projectId, minSilenceSec: 0.6, thresholdDb: -35, paddingSec: 0.1 }, { estimate: { seconds: VIDEO_SEC } });
    const res = await run(h, job.payload);
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { cuts: { start: number; end: number }[]; removedSec: number; versionId: string };
    expect(out.cuts.length).toBe(2);
    expect(out.cuts[0]!.start).toBeCloseTo(3.1, 0);
    expect(out.cuts[0]!.end).toBeCloseTo(4.9, 0);
    expect(out.cuts[1]!.start).toBeCloseTo(8.1, 0);
    expect(out.removedSec).toBeGreaterThan(2.5);
    expect(out.removedSec).toBeLessThan(3.5);
    const { versionId, doc } = await currentDoc(projectId);
    expect(versionId).toBe(out.versionId);
    expect(doc.cuts).toEqual(out.cuts);
    // Source asset untouched.
    expect((await probe(assetPath(h, await assetRow(h, videoId)))).durationSec).toBeGreaterThan(VIDEO_SEC - 0.1);
    const [p] = await h.tdb.db.select().from(schema.projects).where(eq(schema.projects.id, projectId));
    expect(p!.durationSec).toBeCloseTo(VIDEO_SEC - out.removedSec, 1);
    expect(res.row.tokensCharged).toBe(1);
  });

  it('refuses to cut a project with an asset the project does not use (cuts would land on unrelated content)', async () => {
    const other = await makeVideo(h, 'other-speech', VIDEO_SEC, SILENCES);
    const foreignAsset = (await uploadAsset(h, user, other, 'video', 'video/mp4')).id;
    const before = await currentDoc(projectId);
    const balance = await balanceOf(h, user.walletId);
    const job = await createJob(h, user, 'silence_cut', { assetId: foreignAsset, projectId, minSilenceSec: 0.6, thresholdDb: -35, paddingSec: 0.1 }, { estimate: { seconds: VIDEO_SEC } });
    const res = await run(h, job.payload);
    expect(res.row.status).toBe('failed');
    expect(res.row.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { reason: 'asset_not_in_project' } });
    const after = await currentDoc(projectId);
    expect(after.versionId).toBe(before.versionId);
    expect(after.doc.cuts).toEqual(before.doc.cuts);
    expect((await balanceOf(h, user.walletId)).available).toBe(balance.available);
  });

  it('derives pauses from transcript word gaps', () => {
    const pauses = transcriptPauses(
      [
        { id: 'a', start: 0.5, end: 2, words: [{ text: 'سلام', start: 0.5, end: 1 }, { text: 'دنیا', start: 1.1, end: 2 }] },
        { id: 'b', start: 4, end: 5, words: [{ text: 'خوبی', start: 4, end: 5 }] },
      ],
      8,
      0.8,
    );
    // Inner edges shrink by the margin (imprecise word timings never cut speech); media edges stay.
    expect(pauses).toEqual([
      { start: 2.25, end: 3.75 },
      { start: 5.25, end: 8 },
    ]);
    expect(transcriptPauses([{ id: 'c', start: 1, end: 2, words: [{ text: 'الف', start: 1, end: 2 }] }], 2, 0.8)).toEqual([{ start: 0, end: 0.75 }]);
  });
});

describe('tts', () => {
  it('produces a real AAC voice-over asset and adds it to the project', async () => {
    const text = 'سلام به همه دوستان عزیز، امروز می‌خواهیم با هم یک ویدیوی کوتاه بسازیم.';
    const job = await createJob(h, user, 'tts', { text, language: 'fa', speed: 1, projectId }, { estimate: { seconds: 10 } });
    const res = await run(h, job.payload);
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { assetId: string; durationSec: number; versionId: string };
    const asset = await assetRow(h, out.assetId);
    expect(asset.kind).toBe('audio');
    expect(asset.source).toBe('generated');
    expect(asset.mime).toBe('audio/mp4');
    const info = await probe(assetPath(h, asset));
    expect(info.hasAudio).toBe(true);
    expect(info.audioCodec).toBe('aac');
    expect(info.durationSec).toBeGreaterThan(1);
    const { doc } = await currentDoc(projectId);
    const vo = doc.tracks.flatMap((t) => t.clips).find((c) => c.kind === 'audio' && c.assetId === out.assetId);
    expect(vo).toBeTruthy();
    // The project has silence cuts: the voice-over must play whole, not be chopped by them.
    expect(doc.cuts?.length).toBeGreaterThan(0);
    expect(vo && vo.kind === 'audio' && vo.ignoreCuts).toBe(true);
    expect(res.row.tokensCharged).toBe(3);
  });
});

describe('translate', () => {
  it('translates project captions keeping segment timings', async () => {
    const { doc: before } = await currentDoc(projectId);
    const src = before.captions!.segments;
    const job = await createJob(h, user, 'translate', { projectId, sourceLanguage: 'fa', targetLanguage: 'en', applyToProject: true }, { estimate: { seconds: VIDEO_SEC } });
    const res = await run(h, job.payload);
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { segments: { start: number; end: number; words: { text: string }[] }[]; versionId: string; targetLanguage: string };
    expect(out.targetLanguage).toBe('en');
    expect(out.segments.map((s) => [s.start, s.end])).toEqual(src.map((s) => [s.start, s.end]));
    expect(out.segments.every((s) => s.words.length > 0)).toBe(true);
    const { doc } = await currentDoc(projectId);
    expect(doc.captions!.segments).toEqual(out.segments);
  });

  it('fails with a refund when the project has no captions', async () => {
    const other = await createUserProject(h, user, projectDoc(videoId), 'بدون زیرنویس');
    const before = await balanceOf(h, user.walletId);
    const job = await createJob(h, user, 'translate', { projectId: other.projectId, targetLanguage: 'en' }, { estimate: { seconds: 30 } });
    const res = await run(h, job.payload);
    expect(res.row.status).toBe('failed');
    expect((await reservationRow(h, job.reservationId!)).status).toBe('released');
    expect((await balanceOf(h, user.walletId)).available).toBe(before.available);
  });
});

describe('dub', () => {
  it('fits each line between the silence cuts already on the project (no line is chopped by a cut)', () => {
    // Timeline cut [3,5) over a clip that plays media from 10 s at 2× speed → media [16,20).
    const clips = [{ id: 'c', kind: 'video', assetId: 'a', start: 0, duration: 10, mediaStart: 10, speed: 2, volume: 1, fit: 'cover', transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 } }] as never;
    const mediaCuts = mapTimelineRangesToMedia(clips, [{ start: 3, end: 5 }]);
    expect(mediaCuts).toEqual([{ start: 16, end: 20 }]);
    // Line at 12 s, next line at 25 s: the slot ends where the cut starts, not at the next line.
    expect(dubSlot(12, 25, mediaCuts)).toEqual({ start: 12, slot: 4 });
    // A line starting inside the cut becomes audible at the cut's end.
    expect(dubSlot(17, 25, mediaCuts)).toEqual({ start: 20, slot: 5 });
    // Without cuts: up to the next line.
    expect(dubSlot(12, 25, [])).toEqual({ start: 12, slot: 13 });
  });

  it('builds a dub track fitted to the source, ducks the original and replaces captions', async () => {
    const job = await createJob(h, user, 'dub', { assetId: videoId, projectId, sourceLanguage: 'fa', targetLanguage: 'en' }, { estimate: { seconds: VIDEO_SEC } });
    const res = await run(h, job.payload);
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { assetId: string; transcriptId: string; versionId: string };
    const dub = await assetRow(h, out.assetId);
    const info = await probe(assetPath(h, dub));
    expect(info.hasAudio).toBe(true);
    expect(Math.abs(info.durationSec - VIDEO_SEC)).toBeLessThan(0.3);
    const [t] = await h.tdb.db.select().from(schema.transcripts).where(eq(schema.transcripts.id, out.transcriptId));
    expect(t!.language).toBe('en');
    const { doc } = await currentDoc(projectId);
    const video = doc.tracks.flatMap((tr) => tr.clips).find((c) => c.kind === 'video')!;
    expect(video.kind === 'video' && video.volume).toBeLessThanOrEqual(0.15);
    expect(doc.tracks.some((tr) => tr.clips.some((c) => c.kind === 'audio' && c.assetId === out.assetId))).toBe(true);
    expect(res.row.tokensCharged).toBe(4);
  });
});

describe('provider failures', () => {
  it('keeps the reservation across a retryable failure and refunds on the final attempt', async () => {
    const { ProviderError } = await import('@tadvingari/ai');
    const { createWorkerRuntime, runJob } = await import('../src/index');
    const { fakeJob } = await import('./helpers');
    const failing = createWorkerRuntime({
      env: h.env,
      db: h.tdb.db,
      redis: h.redis,
      storage: h.storage,
      log: h.runtime.log,
      queuePrefix: h.prefix,
      ai: {
        ...h.runtime.ai,
        tts: {
          name: 'broken',
          listVoices: () => [],
          synthesize: async () => {
            throw new ProviderError('upstream 503', { provider: 'broken', kind: 'unavailable' });
          },
        },
      },
    });
    const before = await balanceOf(h, user.walletId);
    const job = await createJob(h, user, 'tts', { text: 'متن آزمایشی برای صداگذاری', language: 'fa' }, { estimate: { seconds: 5 } });
    await expect(runJob(failing, fakeJob(job.payload, 2, 0))).rejects.toThrow();
    let [row] = await h.tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, job.payload.jobId));
    expect(row!.status).toBe('queued');
    expect((row!.error as { code: string }).code).toBe('PROVIDER_ERROR');
    expect((await reservationRow(h, job.reservationId!)).status).toBe('active');
    await expect(runJob(failing, fakeJob(job.payload, 2, 1))).rejects.toThrow();
    [row] = await h.tdb.db.select().from(schema.jobs).where(eq(schema.jobs.id, job.payload.jobId));
    expect(row!.status).toBe('failed');
    expect((await reservationRow(h, job.reservationId!)).status).toBe('released');
    expect((await balanceOf(h, user.walletId)).available).toBe(before.available);
  });
});
