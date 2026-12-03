import path from 'node:path';
import type { AssetSource as ComposerAssetSource, CompiledProject } from '@tadvingari/composer';
import { compileProjectForRender } from '@tadvingari/composer/node';
import { RenderError, renderCompiledProject, type RenderCompiledResult, type RenderProgress } from '@tadvingari/renderer';
import { collectAssetIds, computeContentDuration, type ProjectDoc, type Quality } from '@tadvingari/shared';
import { getTemplate } from '@tadvingari/templates';
import type { WorkerRuntime } from '../types';
import { assetFile, loadAssets, type AssetRow } from './assets';
import { resolveBrandKit, withLogoOverlay, type ResolvedBrand } from './brand';
import type { JobOwner } from './owner';

export interface RenderDocOptions {
  doc: ProjectDoc;
  owner: JobOwner;
  quality: Quality;
  watermark: boolean;
  outFile: string;
  /** Scratch dir for downloaded media (non-local storage drivers). */
  workDir: string;
  signal?: AbortSignal;
  onProgress?: (p: RenderProgress) => void;
  title?: string;
  /** Hard timeout (ms); default env RENDER_TIMEOUT_SEC. */
  timeoutMs?: number;
}

export interface RenderDocResult extends RenderCompiledResult {
  warnings: string[];
  brand: ResolvedBrand | null;
  assets: Map<string, AssetRow>;
}

/** Composer AssetSource for a stored asset materialized at `file`. */
function sourceOf(asset: AssetRow, file: string): ComposerAssetSource {
  return { kind: 'file', path: file, mime: asset.mime, durationSec: asset.durationSec };
}

/** Every asset a render needs: clip media, custom fonts and image params of motion/scene templates. */
export function collectRenderAssetIds(doc: ProjectDoc): string[] {
  const ids = new Set(collectAssetIds(doc));
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      if (clip.kind !== 'motion') continue;
      const def = getTemplate(clip.templateId);
      if (!def) continue;
      for (const param of def.meta.params) {
        const value = clip.params[param.key];
        if (param.type === 'image' && typeof value === 'string' && value) ids.add(value);
      }
    }
  }
  return [...ids];
}

/**
 * Compile a document with its assets + brand kit and render it with the HyperFrames renderer
 * (unique temp project dir, cleaned up). Invalid documents fail with RENDER_INVALID_PROJECT.
 */
export async function renderProjectDoc(runtime: WorkerRuntime, opts: RenderDocOptions): Promise<RenderDocResult> {
  const brand = await resolveBrandKit(runtime.db, opts.owner, opts.doc.brandKitId);
  const total = Math.max(opts.doc.duration, computeContentDuration(opts.doc));
  const doc = withLogoOverlay(opts.doc, brand, total);

  const ids = collectRenderAssetIds(doc);
  if (brand?.logoAssetId) ids.push(brand.logoAssetId);
  const assets = await loadAssets(runtime.db, opts.owner, ids);
  const files = new Map<string, string>();
  const mediaDir = path.join(opts.workDir, 'media');
  for (const [id, row] of assets) files.set(id, await assetFile(runtime.storage, row, mediaDir));

  let logoRel: string | null = null;
  if (brand?.logoAssetId) {
    const logo = assets.get(brand.logoAssetId)!;
    const ext = /\.([a-z0-9]{1,5})$/i.exec(logo.storageKey)?.[1]?.toLowerCase() ?? 'png';
    logoRel = `assets/brand-logo.${ext}`;
    brand.brand.logoUrl = logoRel;
  }

  let project: CompiledProject;
  try {
    project = compileProjectForRender(doc, {
      quality: opts.quality,
      watermark: opts.watermark,
      resolveAsset: (assetId) => {
        const row = assets.get(assetId);
        const file = files.get(assetId);
        if (!row || !file) throw new Error(`asset ${assetId} is not available`);
        return sourceOf(row, file);
      },
      ...(brand ? { brand: brand.brand } : {}),
      ...(opts.title ? { title: opts.title } : {}),
    });
  } catch (err) {
    throw new RenderError('RENDER_INVALID_PROJECT', `compile failed: ${(err as Error).message}`);
  }
  if (logoRel && brand?.logoAssetId) project.files[logoRel] = { copyFrom: files.get(brand.logoAssetId)! };

  const result = await renderCompiledProject(runtime.renderer, project, {
    outFile: opts.outFile,
    quality: opts.quality,
    signal: opts.signal,
    onProgress: opts.onProgress,
    timeoutMs: opts.timeoutMs ?? runtime.env.RENDER_TIMEOUT_SEC * 1000,
    workRoot: path.resolve(runtime.env.RENDER_WORKDIR),
  });
  return { ...result, warnings: project.warnings, brand, assets };
}
