import { groupWordsIntoSegments, heuristicHighlights, segmentsToWords, selectHighlights, type HighlightClip, type HighlightPromptInput } from '@tadvingari/ai';
import { AppError, type CaptionSegment, type ProjectDoc } from '@tadvingari/shared';
import { assetFile, loadAsset } from '../lib/assets';
import { assertReservationCovers, sumUsd, tokensFor } from '../lib/billing';
import { motionClip, newDoc, track, videoClip, withTracks } from '../lib/doc';
import { enqueueFollowUpRender, stableUuid } from '../lib/jobs';
import { requireUserId, type JobOwner } from '../lib/owner';
import { createProject, effectiveDuration } from '../lib/projects';
import { captionLineChars, windowSegments, withCaptions } from '../lib/timeline';
import { ensureTranscript } from '../lib/transcript';
import type { JobProcessor } from '../types';

/** Seconds the hook title stays on screen at the start of a short. */
const HOOK_SEC = 3;

/** Highlights from the LLM; the deterministic heuristic when the LLM fails or returns nothing. */
export async function pickHighlights(
  llm: Parameters<typeof selectHighlights>[0],
  input: HighlightPromptInput,
  signal: AbortSignal,
  log: { warn: (o: object, m: string) => void },
): Promise<{ highlights: HighlightClip[]; costUsd: number; provider: string | null }> {
  try {
    const res = await selectHighlights(llm, input, signal);
    if (res.highlights.length) return { highlights: res.highlights.slice(0, input.count), costUsd: res.costUsd, provider: res.provider };
    log.warn({}, 'highlight selection returned no clips; using heuristic');
  } catch (err) {
    if (signal.aborted) throw err;
    log.warn({ err }, 'highlight selection failed; using heuristic');
  }
  let highlights = heuristicHighlights(input);
  if (!highlights.length && input.segments.length) {
    // Short sources: one clip of the whole speech.
    const first = input.segments[0]!;
    const last = input.segments.at(-1)!;
    highlights = [{ start: first.start, end: Math.min(input.durationSec, last.end), title: 'بخش منتخب', hook: '', score: 50, reason: 'whole speech' }];
  }
  return { highlights: highlights.slice(0, input.count), costUsd: 0, provider: null };
}

/** Project document of one short: the source window full-frame, re-segmented captions, a hook title. */
export function shortDoc(
  assetId: string,
  clip: HighlightClip,
  segments: readonly CaptionSegment[],
  opts: { aspect: ProjectDoc['aspect']; captionStyleId?: string | null },
): ProjectDoc {
  const duration = Math.round((clip.end - clip.start) * 1000) / 1000;
  const windowed = windowSegments(segments, clip.start, clip.end);
  const captions = groupWordsIntoSegments(segmentsToWords(windowed), { maxCharsPerLine: captionLineChars(opts.aspect) });
  const hook = clip.hook.trim();
  const doc = withTracks(newDoc(opts.aspect), [
    track('video', [videoClip({ assetId, start: 0, duration, mediaStart: clip.start })]),
    track('motion', hook ? [motionClip({ templateId: 'motion.title', start: 0, duration: Math.min(HOOK_SEC, duration), params: { title: hook.slice(0, 80), subtitle: '', position: 'top', backdrop: true, size: 80 } })] : []),
  ]);
  return { ...doc, duration, ...(captions.length ? { captions: withCaptions(undefined, captions, opts.captionStyleId ?? null) } : {}) };
}

/**
 * `long_to_shorts` job: transcript (reused or transcribed) → LLM-picked self-contained highlights
 * (heuristic fallback) → one 9:16 (or chosen aspect) project per highlight with the source window
 * (`mediaStart`), captions re-timed to the window and a hook title → optional render per short.
 * Charged per started minute of the source.
 */
export const processLongToShorts: JobProcessor<'long_to_shorts'> = async (ctx) => {
  const { input, runtime } = ctx;
  const userId = requireUserId(ctx.payload);
  const owner: JobOwner & { userId: string } = { userId, teamId: ctx.payload.teamId ?? null };
  const asset = await loadAsset(runtime.db, owner, input.assetId, ['video']);
  const dir = await ctx.workDir();

  const transcript = await ensureTranscript(ctx, asset, () => assetFile(runtime.storage, asset, dir), {
    language: 'fa',
    projectId: null,
    userId,
    progress: [3, 55],
    beforeSpend: (seconds) => assertReservationCovers(ctx, 'long_to_shorts', { seconds }),
  });
  if (!transcript.segments.length) {
    throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'در این ویدیو گفتاری پیدا نشد؛ برای ساخت ریلز ویدیویی با صحبت لازم است.' });
  }
  // Charged on the longer of the stored and the transcribed (decoded) length; the hold must cover it.
  const durationSec = Math.max(asset.durationSec ?? 0, transcript.durationSec);
  await assertReservationCovers(ctx, 'long_to_shorts', { seconds: durationSec });

  await ctx.progress(60, 'در حال انتخاب بهترین لحظه‌ها');
  const picked = await pickHighlights(
    runtime.ai.llm,
    { segments: transcript.segments, durationSec, count: input.count, targetDurationSec: input.targetDurationSec },
    ctx.signal,
    ctx.log,
  );
  if (!picked.highlights.length) throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'لحظهٔ مناسبی برای ساخت ریلز پیدا نشد.' });

  const tokensCharged = await tokensFor(runtime.db, 'long_to_shorts', { seconds: durationSec });
  // From here on the job writes projects/renders the user keeps: it can no longer be canceled
  // (and refunded), and ids derived from the job id make a retried attempt reuse what an earlier
  // attempt already created instead of duplicating it.
  await ctx.commit(68, 'در حال ساخت ریلزها');
  const shorts: { projectId: string; versionId: string; start: number; end: number; title: string; score: number; renderJobId?: string }[] = [];
  for (const [i, clip] of [...picked.highlights].sort((a, b) => a.start - b.start).entries()) {
    await ctx.progress(70 + Math.round((i / picked.highlights.length) * 25), 'در حال ساخت ریلزها');
    const doc = shortDoc(asset.id, clip, transcript.segments, { aspect: input.aspect, captionStyleId: input.captionStyleId ?? null });
    const saved = await createProject(runtime.db, owner, { title: clip.title, doc, label: 'ریلز خودکار', id: stableUuid(`${ctx.jobId}:short:${i}`) });
    let renderJobId: string | undefined;
    if (input.autoRender) {
      const r = await enqueueFollowUpRender(runtime, owner, {
        projectId: saved.projectId,
        versionId: saved.versionId,
        durationSec: effectiveDuration(saved.doc),
        parentJobId: ctx.jobId,
        jobId: stableUuid(`${ctx.jobId}:short:${i}:render`),
      });
      if (r.jobId) renderJobId = r.jobId;
      else ctx.log.info({ skipped: r.skipped }, 'auto render skipped');
    }
    shorts.push({ projectId: saved.projectId, versionId: saved.versionId, start: clip.start, end: clip.end, title: clip.title, score: clip.score, ...(renderJobId ? { renderJobId } : {}) });
  }

  return {
    output: { shorts },
    tokensCharged,
    provider: picked.provider ?? transcript.provider ?? 'heuristic',
    providerCostUsd: sumUsd(transcript.costUsd, picked.costUsd),
  };
};
