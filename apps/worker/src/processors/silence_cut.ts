import { detectSilences, probe, silencesToCuts, type SilenceRange } from '@tadvingari/renderer';
import { AppError, type CaptionSegment, type CutRange } from '@tadvingari/shared';
import { assetFile, loadAsset } from '../lib/assets';
import { tokensFor } from '../lib/billing';
import { ownerOf } from '../lib/owner';
import { loadProject, loadVersion, updateProjectDoc } from '../lib/projects';
import { clipsForAsset, mapRangeToTimeline, mergeRanges } from '../lib/timeline';
import { latestTranscript } from '../lib/transcript';
import type { JobProcessor } from '../types';

/** STT word boundaries are approximate; transcript pauses are shrunk by this much next to speech. */
export const TRANSCRIPT_PAUSE_MARGIN_SEC = 0.25;

/**
 * Gaps between transcript words of at least `minSec` (pauses the audio detector may miss under
 * noise/music), shrunk by `margin` on sides that touch a word so imprecise word timings never cut
 * into speech. Gaps at the very start/end of the media keep their outer edge.
 */
export function transcriptPauses(segments: readonly CaptionSegment[], durationSec: number, minSec: number, margin = TRANSCRIPT_PAUSE_MARGIN_SEC): SilenceRange[] {
  const words = segments.flatMap((s) => s.words).sort((a, b) => a.start - b.start);
  if (!words.length) return [];
  const out: SilenceRange[] = [];
  const push = (start: number, end: number, atStart: boolean, atEnd: boolean) => {
    if (end - start < minSec) return;
    const s = atStart ? start : start + margin;
    const e = atEnd ? end : end - margin;
    if (e - s > 0.05) out.push({ start: Math.round(s * 1000) / 1000, end: Math.round(e * 1000) / 1000 });
  };
  let cursor = 0;
  let first = true;
  for (const w of words) {
    push(cursor, w.start, first, false);
    first = false;
    cursor = Math.max(cursor, w.end);
  }
  push(cursor, durationSec, false, true);
  return out;
}

function assetNotInProject(assetId: string, projectId: string): AppError {
  return new AppError('VALIDATION_ERROR', {
    messageFa: 'این فایل در تایم‌لاین پروژه استفاده نشده است؛ برش سکوت را روی فایلی از همین پروژه اجرا کنید.',
    details: { reason: 'asset_not_in_project', assetId, projectId },
  });
}

/**
 * `silence_cut` job: find silent ranges with ffmpeg `silencedetect` plus pauses between transcript
 * words (when the asset has a transcript), keep `paddingSec` of air next to speech, and write the
 * removed ranges into `doc.cuts` (non-destructive: the source file is untouched; the composer
 * applies cuts at preview/render time) as a new project version.
 */
export const processSilenceCut: JobProcessor<'silence_cut'> = async (ctx) => {
  const { input, runtime } = ctx;
  const owner = ownerOf(ctx.payload);
  const asset = await loadAsset(runtime.db, owner, input.assetId, ['video', 'audio']);
  const project = input.projectId ? await loadProject(runtime.db, owner, input.projectId) : null;
  if (project) {
    // Cuts are media ranges of THIS asset mapped through its clips; on a project that does not use
    // the asset they would land on the timeline as raw media times and chop unrelated content.
    const { doc } = await loadVersion(runtime.db, project);
    if (!clipsForAsset(doc, asset.id).length) throw assetNotInProject(asset.id, project.id);
  }
  await ctx.progress(3, 'در حال دریافت فایل');
  const file = await assetFile(runtime.storage, asset, await ctx.workDir());
  const info = await probe(file, { signal: ctx.signal }).catch((err: unknown) => {
    if (ctx.signal.aborted) throw err;
    throw new AppError('MEDIA_UNREADABLE', { cause: err });
  });
  if (!info.hasAudio) throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'این فایل صدا ندارد؛ برش سکوت فقط روی فایل‌های صدادار انجام می‌شود.' });
  const duration = info.durationSec;

  await ctx.progress(15, 'در حال یافتن سکوت‌ها');
  const silences = await detectSilences(file, { thresholdDb: input.thresholdDb, minSilenceSec: input.minSilenceSec, signal: ctx.signal });
  await ctx.progress(55, 'در حال یافتن مکث‌های گفتار');
  const transcript = await latestTranscript(runtime.db, asset.id);
  const pauses = transcript ? transcriptPauses(transcript.segments, duration, Math.max(input.minSilenceSec, 0.8)) : [];
  const merged = mergeRanges([...silences, ...pauses], 0, duration);
  // Media-time ranges to remove (padding keeps natural breathing room next to speech).
  const mediaCuts = silencesToCuts(merged, duration, { padding: input.paddingSec, minCutSec: Math.max(0.25, input.paddingSec * 2) });
  if (mediaCuts.length && mediaCuts.reduce((s, c) => s + c.end - c.start, 0) >= duration - 0.05) {
    throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'در این فایل گفتاری پیدا نشد؛ آستانهٔ سکوت را کمتر کنید.', details: { durationSec: duration } });
  }

  let cuts: CutRange[] = mediaCuts;
  let versionId: string | undefined;
  if (project) {
    await ctx.commit(80, 'در حال اعمال برش‌ها روی پروژه');
    const saved = await updateProjectDoc(runtime.db, owner, project.id, 'برش خودکار سکوت', (doc) => {
      const clips = clipsForAsset(doc, asset.id);
      if (!clips.length) throw assetNotInProject(asset.id, project.id);
      cuts = mergeRanges(mediaCuts.flatMap((c) => mapRangeToTimeline(clips, c)));
      // Cutting this very file's silences: its clips must follow the cuts even if they were
      // added as an uncut voice-over.
      const tracks = doc.tracks.map((t) => ({
        ...t,
        clips: t.clips.map((c) => (c.kind === 'audio' && c.assetId === asset.id && c.ignoreCuts ? { ...c, ignoreCuts: false } : c)),
      }));
      return { ...doc, tracks, cuts: mergeRanges([...(doc.cuts ?? []), ...cuts]) };
    });
    versionId = saved.versionId;
  }
  const removedSec = Math.round(cuts.reduce((s, c) => s + (c.end - c.start), 0) * 1000) / 1000;

  return {
    output: { cuts, removedSec, ...(versionId ? { versionId } : {}) },
    tokensCharged: await tokensFor(runtime.db, 'silence_cut', { seconds: duration }),
    provider: 'ffmpeg',
    providerCostUsd: 0,
  };
};
