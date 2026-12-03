import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { sniffImageMime } from '@tadvingari/ai';
import { AppError } from '@tadvingari/shared';
import { assetFile, loadAsset, storeAsset } from '../lib/assets';
import { tokensFor } from '../lib/billing';
import { writeBytes } from '../lib/media';
import { ownerOf } from '../lib/owner';
import type { JobProcessor } from '../types';

/** Largest source image sent to the background-removal provider. */
const MAX_INPUT_BYTES = 20 * 1024 * 1024;

/**
 * `bg_remove` job: send the image (or logo) to the background-removal provider and store the
 * transparent PNG as a new asset of the same kind ("‹name›-no-bg.png"). Charged per image.
 */
export const processBgRemove: JobProcessor<'bg_remove'> = async (ctx) => {
  const { input, runtime } = ctx;
  const owner = ownerOf(ctx.payload);
  const asset = await loadAsset(runtime.db, owner, input.assetId, ['image', 'logo']);
  if (asset.mime === 'image/svg+xml') throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'حذف پس‌زمینه برای فایل‌های SVG لازم نیست.' });
  const dir = await ctx.workDir();
  const file = await assetFile(runtime.storage, asset, dir);
  const bytes = new Uint8Array(await readFile(file));
  if (bytes.byteLength > MAX_INPUT_BYTES) throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'حجم تصویر برای حذف پس‌زمینه زیاد است.' });
  const mime = sniffImageMime(bytes) ?? asset.mime;
  await ctx.progress(10, 'در حال حذف پس‌زمینه');
  const res = await runtime.ai.bgRemoval.removeBackground({ image: bytes, mime }, ctx.signal);
  if (sniffImageMime(res.image) !== 'image/png') throw new AppError('PROVIDER_ERROR', { messageFa: 'خروجی حذف پس‌زمینه معتبر نبود.' });
  await ctx.progress(80, 'در حال ذخیرهٔ تصویر');
  const out = await writeBytes(dir, 'no-bg', res.image, 'image/png');
  const base = path.parse(asset.filename).name.slice(0, 80) || 'image';
  const stored = await storeAsset(runtime, {
    owner,
    kind: asset.kind,
    source: 'generated',
    file: out,
    filename: `${base}-no-bg.png`,
    mime: 'image/png',
    meta: { generator: 'bg_remove', sourceAssetId: asset.id, provider: res.provider, model: res.model, jobId: ctx.jobId },
  });
  return {
    output: { assetId: stored.id },
    tokensCharged: await tokensFor(runtime.db, 'bg_remove', { count: 1 }),
    provider: res.provider,
    providerCostUsd: res.costUsd,
  };
};
