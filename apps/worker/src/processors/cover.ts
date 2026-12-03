import path from 'node:path';
import { fallbackCoverDesign, generateCoverDesign, normalizePersian, type CoverDesign } from '@tadvingari/ai';
import { watermarkRequired } from '@tadvingari/billing';
import { eq, schema } from '@tadvingari/db';
import { probe } from '@tadvingari/renderer';
import type { Aspect } from '@tadvingari/shared';
import { assetFile, loadAsset, storeAsset, type AssetRow } from '../lib/assets';
import { ownerPlan, providerUnitCost, sumUsd, tokensFor } from '../lib/billing';
import { resolveBrandKit } from '../lib/brand';
import { imageClip, motionClip, newDoc, track, withTracks } from '../lib/doc';
import { grabFramePng, writeBytes } from '../lib/media';
import { ownerOf, type JobOwner } from '../lib/owner';
import { loadProject, loadVersion, type ProjectRow } from '../lib/projects';
import { renderProjectDoc } from '../lib/render';
import { progressReporter } from '../lib/progress';
import type { JobProcessor, ProcessorContext } from '../types';
import { IMAGE_SIZES } from './image_gen';

/** Length of the title animation rendered for the cover; the still is grabbed after the entrance. */
const COVER_DOC_SEC = 3;
const COVER_GRAB_SEC = 2;

/** The project's first visible video asset (cover frame source when no asset is given). */
function projectVideoAssetId(doc: { tracks: { hidden?: boolean; clips: { kind: string; assetId?: string; mediaStart?: number }[] }[] }): { assetId: string; at: number } | null {
  for (const t of doc.tracks) {
    if (t.hidden) continue;
    for (const c of t.clips) if (c.kind === 'video' && c.assetId) return { assetId: c.assetId, at: c.mediaStart ?? 0 };
  }
  return null;
}

interface Background {
  asset: AssetRow;
  fit: 'cover' | 'contain';
  costUsd: number;
  provider: string | null;
}

/** Background image of the cover: a frame of the video, the given image, or an AI-generated one. */
async function coverBackground(
  ctx: ProcessorContext<'cover'>,
  owner: JobOwner,
  project: ProjectRow | null,
  design: CoverDesign,
  aspect: Aspect,
): Promise<Background> {
  const { input, runtime } = ctx;
  const dir = await ctx.workDir();
  let source: { asset: AssetRow; at: number } | null = null;
  if (input.assetId) {
    const asset = await loadAsset(runtime.db, owner, input.assetId, ['video', 'image', 'logo']);
    if (asset.kind !== 'video') return { asset, fit: asset.kind === 'logo' ? 'contain' : 'cover', costUsd: 0, provider: null };
    source = { asset, at: 0 };
  } else if (project) {
    const ref = projectVideoAssetId((await loadVersion(runtime.db, project)).doc);
    if (ref) source = { asset: await loadAsset(runtime.db, owner, ref.assetId, ['video']), at: ref.at };
  }
  if (source) {
    const file = await assetFile(runtime.storage, source.asset, dir);
    const info = await probe(file, { signal: ctx.signal });
    const at = Math.min(Math.max(0, info.durationSec - 0.1), source.at + Math.min(3, info.durationSec * 0.3));
    const frame = await grabFramePng(file, path.join(dir, 'frame.png'), at, ctx.signal);
    const asset = await storeAsset(runtime, {
      owner,
      kind: 'image',
      source: 'generated',
      file: frame,
      filename: 'cover-frame.png',
      mime: 'image/png',
      meta: { generator: 'cover_frame', sourceAssetId: source.asset.id, atSec: at, jobId: ctx.jobId },
    });
    return { asset, fit: 'cover', costUsd: 0, provider: null };
  }
  const size = IMAGE_SIZES[aspect];
  const res = await runtime.ai.imageGen.generate({ prompt: design.imagePrompt, width: size.width, height: size.height, count: 1, style: input.style ?? design.mood }, ctx.signal);
  const img = res.images[0];
  if (!img) throw new Error('image generation returned no image');
  const file = await writeBytes(dir, 'cover-bg', img.data, img.mime);
  const asset = await storeAsset(runtime, {
    owner,
    kind: 'image',
    source: 'generated',
    file,
    filename: path.basename(file),
    mime: img.mime,
    meta: { generator: 'cover_background', provider: res.provider, prompt: design.imagePrompt, jobId: ctx.jobId },
  });
  return { asset, fit: 'cover', costUsd: res.costUsd, provider: res.provider };
}

/**
 * `cover` job: art direction by the LLM (palette, text placement, background prompt; a seeded
 * fallback design when the LLM fails), background from a video frame / the given image / the image
 * model, Persian title + subtitle laid out by the `motion.title` template and rendered by the same
 * HyperFrames pipeline as videos (so Persian shaping is exact), grabbed as a 1080p PNG. With a
 * project the cover becomes its thumbnail.
 */
export const processCover: JobProcessor<'cover'> = async (ctx) => {
  const { input, runtime } = ctx;
  const owner = ownerOf(ctx.payload);
  const project = input.projectId ? await loadProject(runtime.db, owner, input.projectId) : null;
  const plan = await ownerPlan(runtime.db, owner, runtime.now());
  const brandKitId = project ? ((await loadVersion(runtime.db, project)).doc.brandKitId ?? null) : null;
  const brand = await resolveBrandKit(runtime.db, owner, brandKitId);
  const title = normalizePersian(input.title);
  const subtitle = input.subtitle ? normalizePersian(input.subtitle) : '';

  await ctx.progress(5, 'در حال طراحی کاور');
  const designInput = {
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(input.style ? { style: input.style } : {}),
    aspect: input.aspect,
    ...(project ? { topic: project.title } : {}),
    ...(brand?.brand.colors.length ? { brandColors: brand.brand.colors } : {}),
  };
  let design: CoverDesign;
  let llmCost = 0;
  let provider: string | null = null;
  try {
    const res = await generateCoverDesign(runtime.ai.llm, designInput, ctx.signal);
    design = res.data;
    llmCost = res.costUsd;
    provider = res.provider;
  } catch (err) {
    if (ctx.signal.aborted) throw err;
    ctx.log.warn({ err }, 'cover design failed; using fallback design');
    design = fallbackCoverDesign(designInput);
  }

  await ctx.progress(20, 'در حال آماده‌سازی تصویر زمینه');
  const bg = await coverBackground(ctx, owner, project, design, input.aspect);

  await ctx.progress(40, 'در حال چیدمان عنوان');
  const accent = design.palette[1] ?? design.palette[0] ?? '#FFD400';
  let doc = withTracks(newDoc(input.aspect, design.palette[0] ?? '#000000'), [
    track('video', [imageClip({ assetId: bg.asset.id, start: 0, duration: COVER_DOC_SEC, kenBurns: false, fit: bg.fit })]),
    track('motion', [
      motionClip({
        templateId: 'motion.title',
        start: 0,
        duration: COVER_DOC_SEC,
        params: { title, subtitle, textColor: '#FFFFFF', accentColor: accent, position: design.textPlacement, backdrop: true, size: 120 },
      }),
    ]),
  ]);
  doc = { ...doc, duration: COVER_DOC_SEC, ...(brand ? { brandKitId: brand.kit.id } : {}) };

  const dir = await ctx.workDir();
  const video = path.join(dir, 'cover.mp4');
  const progress = progressReporter(ctx, 40, 85, 'در حال ساخت کاور', 1000);
  const rendered = await renderProjectDoc(runtime, {
    doc,
    owner,
    quality: '1080p',
    watermark: watermarkRequired(plan.entitlements),
    outFile: video,
    workDir: dir,
    signal: ctx.signal,
    title,
    onProgress: (p) => progress.report(p.progress),
  });
  await progress.flush();
  const png = await grabFramePng(video, path.join(dir, 'cover.png'), COVER_GRAB_SEC, ctx.signal);
  await ctx.progress(90, 'در حال ذخیرهٔ کاور');
  const asset = await storeAsset(runtime, {
    owner,
    kind: 'image',
    source: 'generated',
    file: png,
    filename: 'cover.png',
    mime: 'image/png',
    meta: { generator: 'cover', title, subtitle, design, backgroundAssetId: bg.asset.id, projectId: project?.id ?? null, jobId: ctx.jobId },
  });
  if (project) {
    await runtime.db.update(schema.projects).set({ thumbnailAssetId: asset.id }).where(eq(schema.projects.id, project.id));
  }
  const cpuPerMin = await providerUnitCost(runtime.db, 'render.cpu.per_min', 0.004);
  return {
    output: { assetId: asset.id },
    tokensCharged: await tokensFor(runtime.db, 'cover', { count: 1 }),
    provider: bg.provider ?? provider ?? runtime.renderer.name,
    providerCostUsd: sumUsd(llmCost, bg.costUsd, (rendered.renderMs / 60_000) * cpuPerMin),
  };
};
