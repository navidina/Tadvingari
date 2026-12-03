import { assetFile, loadAsset } from '../lib/assets';
import { assertReservationCovers, tokensFor } from '../lib/billing';
import { ownerOf } from '../lib/owner';
import { loadProject, updateProjectDoc } from '../lib/projects';
import { captionLineChars, mapSegmentsToTimeline, withCaptions } from '../lib/timeline';
import { saveTranscript, transcribeFile } from '../lib/transcript';
import type { JobProcessor } from '../types';

/**
 * `transcribe` job: extract 16 kHz mono audio, run STT (word timestamps) through the model router,
 * normalize Persian text and fix obvious spelling with the LLM (timings preserved), group words
 * into caption segments, store a `transcripts` row and — when asked — put the captions on the
 * project (re-timed onto the asset's clips) as a new version. Charged per started minute.
 */
export const processTranscribe: JobProcessor<'transcribe'> = async (ctx) => {
  const { input, runtime } = ctx;
  const owner = ownerOf(ctx.payload);
  const asset = await loadAsset(runtime.db, owner, input.assetId, ['video', 'audio']);
  const project = input.projectId ? await loadProject(runtime.db, owner, input.projectId) : null;
  await ctx.progress(2, 'در حال دریافت فایل');
  const file = await assetFile(runtime.storage, asset, await ctx.workDir());

  const result = await transcribeFile(ctx, file, {
    language: input.language,
    spellFix: true,
    segment: { maxCharsPerLine: captionLineChars(project?.aspect ?? '9:16') },
    progress: [5, 85],
    beforeSpend: (seconds) => assertReservationCovers(ctx, 'transcribe', { seconds }),
  });

  await ctx.commit(87, 'در حال ذخیرهٔ متن');
  const transcript = await saveTranscript(runtime.db, { asset, projectId: project?.id ?? null, jobId: ctx.jobId, userId: owner.userId, result });

  let versionId: string | undefined;
  if (project && input.applyToProject && result.segments.length > 0) {
    await ctx.progress(90, 'در حال افزودن زیرنویس به پروژه');
    const saved = await updateProjectDoc(runtime.db, owner, project.id, 'زیرنویس خودکار', (doc) => ({
      ...doc,
      captions: withCaptions(doc.captions, mapSegmentsToTimeline(doc, asset.id, result.segments)),
    }));
    versionId = saved.versionId;
  }

  return {
    output: {
      transcriptId: transcript.id,
      language: result.language,
      durationSec: result.durationSec,
      segments: result.segments,
      ...(versionId ? { versionId } : {}),
    },
    tokensCharged: await tokensFor(runtime.db, 'transcribe', { seconds: result.durationSec }),
    provider: result.provider,
    providerCostUsd: result.costUsd,
  };
};
