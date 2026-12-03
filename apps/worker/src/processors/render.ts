import path from 'node:path';
import { canExport, getConfigNumber, PRICING_KEYS, recordRenderUsage, settleRenderQuota, DEFAULT_HD_EXPORT_TOKENS_PER_MINUTE, watermarkRequired } from '@tadvingari/billing';
import { probe, RenderError } from '@tadvingari/renderer';
import { AppError, aspectSize, startedMinutes } from '@tadvingari/shared';
import { renderOutputKey } from '@tadvingari/storage';
import { storeAsset } from '../lib/assets';
import { ownerPlan, providerUnitCost, sumUsd } from '../lib/billing';
import { ownerOf } from '../lib/owner';
import { progressReporter } from '../lib/progress';
import { loadProject, loadVersion } from '../lib/projects';
import { renderProjectDoc } from '../lib/render';
import type { JobProcessor } from '../types';

/** Render CPU cost fallback (USD per rendered minute of output) when pricing_config has none. */
const RENDER_CPU_USD_PER_MIN = 0.004;

function safeFilename(title: string): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${base || 'tadvingari'}.mp4`;
}

/**
 * `render` job: compile the project version (assets, brand kit, free-tier watermark) with
 * @tadvingari/composer, render it with HyperFrames, verify and upload the mp4 as a `render` asset
 * with a thumbnail and record the rendered seconds against the monthly quota. HD exports paid with
 * tokens are charged per started output minute. Cancel → the CLI process group is killed.
 */
export const processRender: JobProcessor<'render'> = async (ctx) => {
  const { input, runtime } = ctx;
  const owner = ownerOf(ctx.payload);
  await ctx.progress(1, 'در حال آماده‌سازی پروژه');
  const project = await loadProject(runtime.db, owner, input.projectId);
  const { doc } = await loadVersion(runtime.db, project, input.versionId);

  // Defense in depth: the API decides quality/watermark; never render an unpaid HD export or drop
  // a watermark the owner's plan requires.
  const plan = await ownerPlan(runtime.db, owner, runtime.now());
  const included = canExport(input.quality, plan.entitlements);
  if (!included && !ctx.payload.reservationId && owner.userId) {
    throw new AppError('PLAN_REQUIRED', { messageFa: 'خروجی ۱۰۸۰p در پلن شما نیاز به توکن دارد.', details: { quality: input.quality } });
  }
  const watermark = input.watermark || (included && watermarkRequired(plan.entitlements));
  const dir = await ctx.workDir();
  const outFile = path.join(dir, 'out.mp4');

  await ctx.progress(4, 'در حال آماده‌سازی فایل‌ها');
  const progress = progressReporter(ctx, 5, 90, 'در حال ساخت ویدیو', 1000);
  const result = await renderProjectDoc(runtime, {
    doc,
    owner,
    quality: input.quality,
    watermark,
    outFile,
    workDir: dir,
    signal: ctx.signal,
    title: project.title,
    onProgress: (p) => progress.report(p.progress),
  });
  await progress.flush();
  if (result.warnings.length) ctx.log.warn({ warnings: result.warnings }, 'render compile warnings');

  const expected = aspectSize(doc.aspect, input.quality);
  const info = await probe(outFile, { signal: ctx.signal });
  if (!info.hasVideo || info.width !== expected.width || info.height !== expected.height || info.durationSec <= 0) {
    throw new RenderError('RENDER_OUTPUT_INVALID', `unexpected output ${info.width}x${info.height} (${info.durationSec}s), expected ${expected.width}x${expected.height}`);
  }

  await ctx.commit(92, 'در حال ذخیرهٔ خروجی');
  const asset = await storeAsset(runtime, {
    owner,
    kind: 'video',
    source: 'render',
    file: outFile,
    filename: safeFilename(project.title),
    mime: 'video/mp4',
    storageKey: (_id, ok) => renderOutputKey(ok, ctx.jobId),
    probed: info,
    meta: {
      jobId: ctx.jobId,
      projectId: project.id,
      versionId: input.versionId,
      quality: input.quality,
      watermark,
      renderMs: result.renderMs,
      ...(result.warnings.length ? { warnings: result.warnings.slice(0, 20) } : {}),
    },
  });

  const now = runtime.now();
  // The quota hold taken at enqueue is trued up to the rendered length; renders enqueued without a
  // hold (older rows) are recorded as before.
  if (owner.userId && !(await settleRenderQuota(runtime.db, ctx.jobId, info.durationSec))) {
    await recordRenderUsage(runtime.db, { userId: owner.userId, teamId: owner.teamId, seconds: info.durationSec, now });
  }

  // HD exports paid with tokens: charge the started minutes actually rendered (≤ reservation).
  let tokensCharged = 0;
  if (ctx.payload.reservationId) {
    const perMin = await getConfigNumber(runtime.db, PRICING_KEYS.hdExportTokensPerMinute, DEFAULT_HD_EXPORT_TOKENS_PER_MINUTE);
    tokensCharged = Math.max(1, startedMinutes(info.durationSec)) * perMin;
  }
  const cpuPerMin = await providerUnitCost(runtime.db, 'render.cpu.per_min', RENDER_CPU_USD_PER_MIN);
  await ctx.progress(99, 'ویدیو آماده شد');
  return {
    output: {
      assetId: asset.id,
      durationSec: info.durationSec,
      width: expected.width,
      height: expected.height,
      quality: input.quality,
      watermark,
      renderMs: result.renderMs,
    },
    tokensCharged,
    provider: runtime.renderer.name,
    providerCostUsd: sumUsd((result.renderMs / 60_000) * cpuPerMin),
  };
};
