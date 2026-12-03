import { normalizePersian } from '@tadvingari/ai';
import type { Aspect } from '@tadvingari/shared';
import { storeAsset } from '../lib/assets';
import { tokensFor } from '../lib/billing';
import { extensionForMime, writeBytes } from '../lib/media';
import { ownerOf } from '../lib/owner';
import type { JobProcessor } from '../types';

/** Image model sizes per aspect (multiples of 64, ~1 MP). */
export const IMAGE_SIZES: Record<Aspect, { width: number; height: number }> = {
  '1:1': { width: 1024, height: 1024 },
  '9:16': { width: 768, height: 1344 },
  '16:9': { width: 1344, height: 768 },
};

/**
 * `image_gen` job: generate `count` images through the router (cheapest healthy provider first,
 * fallback on failure) and store each as a `generated` image asset. Charged per image produced.
 */
export const processImageGen: JobProcessor<'image_gen'> = async (ctx) => {
  const { input, runtime } = ctx;
  const owner = ownerOf(ctx.payload);
  const size = IMAGE_SIZES[input.aspect];
  await ctx.progress(5, 'در حال ساخت تصویر');
  const res = await runtime.ai.imageGen.generate(
    { prompt: normalizePersian(input.prompt), width: size.width, height: size.height, count: input.count, ...(input.style ? { style: input.style } : {}) },
    ctx.signal,
  );
  const dir = await ctx.workDir();
  await ctx.commit(70, 'در حال ذخیرهٔ تصویر');
  const assetIds: string[] = [];
  for (const [i, img] of res.images.slice(0, input.count).entries()) {
    await ctx.progress(70 + Math.round((i / Math.max(1, res.images.length)) * 25), 'در حال ذخیرهٔ تصویر');
    const file = await writeBytes(dir, `image-${i + 1}`, img.data, img.mime);
    const asset = await storeAsset(runtime, {
      owner,
      kind: 'image',
      source: 'generated',
      file,
      filename: `image-${i + 1}.${extensionForMime(img.mime)}`,
      mime: img.mime,
      meta: { generator: 'image_gen', provider: res.provider, model: res.model, prompt: input.prompt, style: input.style ?? null, jobId: ctx.jobId },
    });
    assetIds.push(asset.id);
  }
  return {
    output: { assetIds },
    tokensCharged: await tokensFor(runtime.db, 'image_gen', { count: Math.max(1, assetIds.length) }),
    provider: res.provider,
    providerCostUsd: res.costUsd,
  };
};
