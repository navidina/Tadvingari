import path from 'node:path';
import { normalizePersian, segmentText, translateSegments } from '@tadvingari/ai';
import { mixAudio, probeMeasured, type MixInput } from '@tadvingari/renderer';
import type { DbOrTx } from '@tadvingari/db';
import { AppError, type CutRange } from '@tadvingari/shared';
import { assetFile, loadAsset, storeAsset } from '../lib/assets';
import { assertReservationCovers, sumUsd, tokensFor } from '../lib/billing';
import { audioClip, track } from '../lib/doc';
import { fitAudioToSlot, silentWav, toM4a, writeBytes } from '../lib/media';
import { ownerOf } from '../lib/owner';
import { loadProject, loadVersion, updateProjectDoc, type ProjectRow } from '../lib/projects';
import { clipsForAsset, dubSlot, mapSegmentsToTimeline, mapTimelineRangesToMedia, withCaptions } from '../lib/timeline';
import { ensureTranscript, saveTranscript } from '../lib/transcript';
import type { JobProcessor } from '../types';

async function projectMediaCuts(db: DbOrTx, project: ProjectRow, assetId: string): Promise<CutRange[]> {
  const { doc } = await loadVersion(db, project);
  if (!doc.cuts?.length) return [];
  return mapTimelineRangesToMedia(clipsForAsset(doc, assetId), doc.cuts);
}

/** Volume the original speech is ducked to under the dub. */
export const DUCK_VOLUME = 0.15;

/**
 * `dub` job: transcript of the source language (reused or transcribed) → translation per segment
 * (timings preserved) → TTS per line, time-stretched with `atempo` (0.9×–1.35×) to fit the slot
 * until the next line → one mixed dub track over the full media length. With a project: the dub
 * goes on a new audio track aligned with every clip of the asset, the original is ducked and the
 * captions are replaced by the translation (new version). Charged per started minute.
 */
export const processDub: JobProcessor<'dub'> = async (ctx) => {
  const { input, runtime } = ctx;
  const owner = ownerOf(ctx.payload);
  if (input.sourceLanguage === input.targetLanguage) throw new AppError('VALIDATION_ERROR', { messageFa: 'زبان مقصد باید با زبان مبدأ متفاوت باشد.' });
  const asset = await loadAsset(runtime.db, owner, input.assetId, ['video', 'audio']);
  const project = input.projectId ? await loadProject(runtime.db, owner, input.projectId) : null;
  const dir = await ctx.workDir();
  const file = await assetFile(runtime.storage, asset, dir);
  // Measured length (packets), not just the container header the upload declared.
  const info = await probeMeasured(file, { signal: ctx.signal });
  if (!info.hasAudio) throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'این فایل صدا ندارد؛ دوبله فقط روی فایل‌های گفتاری انجام می‌شود.' });
  const duration = info.durationSec;
  await assertReservationCovers(ctx, 'dub', { seconds: duration });

  // Silence cuts already on the project, as media ranges of this file: dubbed lines are fitted
  // between them (a cut inside a line's slot would otherwise chop the line).
  const mediaCuts = project ? await projectMediaCuts(runtime.db, project, asset.id) : [];

  const transcript = await ensureTranscript(ctx, asset, async () => file, {
    language: input.sourceLanguage,
    projectId: project?.id ?? null,
    userId: owner.userId,
    progress: [3, 35],
  });
  const source = transcript.segments.filter((s) => s.words.length);
  if (!source.length) throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'در این فایل گفتاری برای دوبله پیدا نشد.' });

  await ctx.progress(40, 'در حال ترجمه');
  const translated = await translateSegments(runtime.ai.translation, source, input.sourceLanguage, input.targetLanguage, { signal: ctx.signal });

  const costs: number[] = [transcript.costUsd, translated.costUsd];
  const lines: MixInput[] = [];
  let ttsProvider: string | null = null;
  for (const [i, seg] of translated.segments.entries()) {
    ctx.signal.throwIfAborted();
    await ctx.progress(45 + Math.round((i / translated.segments.length) * 40), 'در حال ساخت صدای دوبله');
    const raw = segmentText(seg).trim();
    if (!raw) continue;
    const text = input.targetLanguage === 'fa' ? normalizePersian(raw) : raw;
    const res = await runtime.ai.tts.synthesize({ text, language: input.targetLanguage, ...(input.voice ? { voice: input.voice } : {}) }, ctx.signal);
    ttsProvider ??= res.provider;
    costs.push(res.costUsd);
    const rawFile = await writeBytes(dir, `dub-raw-${i}`, res.audio, res.mime);
    const next = Math.min(translated.segments[i + 1]?.start ?? duration, duration);
    const { start, slot } = dubSlot(seg.start, next, mediaCuts);
    const fit = await fitAudioToSlot(rawFile, path.join(dir, `dub-fit-${i}.wav`), slot, ctx.signal);
    lines.push({ file: fit.file, delaySec: start });
  }
  if (!lines.length) throw new AppError('PROVIDER_ERROR', { messageFa: 'ساخت صدای دوبله ناموفق بود.' });

  await ctx.progress(87, 'در حال میکس دوبله');
  const base = await silentWav(path.join(dir, 'dub-base.wav'), duration, ctx.signal);
  const mixed = await mixAudio([{ file: base }, ...lines], path.join(dir, 'dub.wav'), { durationSec: duration, signal: ctx.signal });
  const m4a = await toM4a(mixed, path.join(dir, 'dub.m4a'), ctx.signal);
  await ctx.commit(90, 'در حال ذخیرهٔ دوبله');
  const dub = await storeAsset(runtime, {
    owner,
    kind: 'audio',
    source: 'generated',
    file: m4a,
    filename: `dub-${input.targetLanguage}.m4a`,
    mime: 'audio/mp4',
    meta: { generator: 'dub', sourceAssetId: asset.id, sourceLanguage: input.sourceLanguage, targetLanguage: input.targetLanguage, provider: ttsProvider, jobId: ctx.jobId },
  });
  const saved = await saveTranscript(runtime.db, {
    asset,
    projectId: project?.id ?? null,
    jobId: ctx.jobId,
    userId: owner.userId,
    result: { language: input.targetLanguage, segments: translated.segments, durationSec: duration, provider: translated.provider },
  });

  let versionId: string | undefined;
  if (project) {
    await ctx.progress(94, 'در حال افزودن دوبله به پروژه');
    const v = await updateProjectDoc(runtime.db, owner, project.id, 'دوبله', (doc) => {
      const clips = clipsForAsset(doc, asset.id);
      const dubClips = clips.length
        ? clips.map((c) => ({ ...audioClip({ assetId: dub.id, start: c.start, duration: c.duration, mediaStart: c.mediaStart }), speed: c.speed }))
        : [audioClip({ assetId: dub.id, start: 0, duration })];
      const ids = new Set(clips.map((c) => c.id));
      const tracks = doc.tracks.map((t) => ({
        ...t,
        clips: t.clips.map((c) => ((c.kind === 'video' || c.kind === 'audio') && ids.has(c.id) ? { ...c, volume: Math.min(c.volume, DUCK_VOLUME) } : c)),
      }));
      return {
        ...doc,
        tracks: [...tracks, track('audio', dubClips)],
        captions: withCaptions(doc.captions, mapSegmentsToTimeline(doc, asset.id, translated.segments)),
      };
    });
    versionId = v.versionId;
  }

  return {
    output: { assetId: dub.id, transcriptId: saved.id, ...(versionId ? { versionId } : {}) },
    tokensCharged: await tokensFor(runtime.db, 'dub', { seconds: duration }),
    provider: ttsProvider ?? translated.provider,
    providerCostUsd: sumUsd(...costs),
  };
};
