import { translateSegments } from '@tadvingari/ai';
import { AppError } from '@tadvingari/shared';
import { tokensFor } from '../lib/billing';
import { ownerOf } from '../lib/owner';
import { loadProject, loadVersion, updateProjectDoc } from '../lib/projects';
import { withCaptions } from '../lib/timeline';
import type { JobProcessor } from '../types';

/**
 * `translate` job: translate the project's caption segments (one line per segment, so start/end
 * timings are preserved; words are re-distributed inside each segment) and, by default, save them
 * as the project's captions in a new version. Charged per started minute of the captioned timeline (same basis as the API estimate).
 */
export const processTranslate: JobProcessor<'translate'> = async (ctx) => {
  const { input, runtime } = ctx;
  const owner = ownerOf(ctx.payload);
  const project = await loadProject(runtime.db, owner, input.projectId);
  const { doc } = await loadVersion(runtime.db, project);
  const source = doc.captions?.segments.filter((s) => s.words.some((w) => w.text.trim())) ?? [];
  if (!source.length) {
    throw new AppError('VALIDATION_ERROR', { messageFa: 'این پروژه زیرنویسی برای ترجمه ندارد؛ ابتدا زیرنویس خودکار بسازید.' });
  }
  if (input.sourceLanguage === input.targetLanguage) {
    throw new AppError('VALIDATION_ERROR', { messageFa: 'زبان مبدأ و مقصد یکسان است.' });
  }
  await ctx.progress(10, 'در حال ترجمهٔ زیرنویس');
  const res = await translateSegments(runtime.ai.translation, source, input.sourceLanguage, input.targetLanguage, {
    context: project.title,
    signal: ctx.signal,
  });

  let versionId: string | undefined;
  if (input.applyToProject) {
    await ctx.progress(85, 'در حال ذخیرهٔ زیرنویس ترجمه‌شده');
    const saved = await updateProjectDoc(runtime.db, owner, project.id, 'ترجمهٔ زیرنویس', (current) => ({
      ...current,
      captions: withCaptions(current.captions, res.segments),
    }));
    versionId = saved.versionId;
  }
  const captionSec = source.reduce((m, s) => Math.max(m, s.end), 0);
  return {
    output: { targetLanguage: input.targetLanguage, segments: res.segments, ...(versionId ? { versionId } : {}) },
    tokensCharged: await tokensFor(runtime.db, 'translate', { seconds: Math.max(1, captionSec) }),
    provider: res.provider,
    providerCostUsd: res.costUsd,
  };
};
