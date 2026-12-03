import path from 'node:path';
import { brandFontFaces, totalCutDuration, type AssetSource as ComposerAssetSource, type CompiledProject, type CustomFontFace, type TemplateLookup } from '@tadvingari/composer';
import { compileProjectForRender } from '@tadvingari/composer/node';
import { and, eq, inArray, schema, type DbOrTx } from '@tadvingari/db';
import { RenderError, renderCompiledProject, type RenderCompiledResult, type RenderProgress } from '@tadvingari/renderer';
import { collectAssetIds, computeContentDuration, type ProjectDoc, type Quality } from '@tadvingari/shared';
import { getTemplate, marketplaceTemplateDef, templateLookupWith, type TemplateDef } from '@tadvingari/templates';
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
  /** Hard timeout (ms); default renderTimeoutMs (scaled with the output length and quality). */
  timeoutMs?: number;
}

/** Wall-clock seconds of rendering budgeted per second of output (headless Chrome capture + encode). */
export const RENDER_SEC_PER_OUTPUT_SEC: Record<Quality, number> = { '720p': 4, '1080p': 8 };
/** Fixed budget for browser start, asset staging and muxing (s). */
export const RENDER_OVERHEAD_SEC = 120;

/**
 * Hard timeout of a render: RENDER_TIMEOUT_SEC is the floor, longer outputs get time in
 * proportion to their length. A fixed timeout made every long (e.g. 60 min 1080p) export time out
 * — after hours of work, and again on each retry — no matter how healthy the worker was.
 */
export function renderTimeoutMs(env: { RENDER_TIMEOUT_SEC: number }, outputSec: number, quality: Quality): number {
  const scaled = Math.max(0, outputSec) * RENDER_SEC_PER_OUTPUT_SEC[quality] + RENDER_OVERHEAD_SEC;
  return Math.round(Math.max(env.RENDER_TIMEOUT_SEC, scaled) * 1000);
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

/** Template ids a document renders: motion/scene clips and the caption style. */
function docTemplateIds(doc: ProjectDoc): string[] {
  const ids = new Set<string>();
  for (const track of doc.tracks) for (const clip of track.clips) if (clip.kind === 'motion') ids.add(clip.templateId);
  if (doc.captions?.enabled && doc.captions.segments.length) ids.add(doc.captions.styleId);
  return [...ids];
}

/**
 * Templates for rendering `doc`: the built-in registry plus the approved marketplace templates
 * (`marketplace_templates`, the same rows and TemplateDef the API catalog uses) the document
 * references. The API gates purchases before export; anything still unknown here fails the
 * compile (RENDER_INVALID_PROJECT) instead of exporting a video without it.
 */
export async function loadRenderTemplates(db: DbOrTx, doc: ProjectDoc): Promise<TemplateLookup> {
  const wanted = docTemplateIds(doc).filter((id) => !getTemplate(id));
  if (!wanted.length) return templateLookupWith([]);
  const rows = await db
    .select({ templateId: schema.marketplaceTemplates.templateId, meta: schema.marketplaceTemplates.meta, sourceHtml: schema.marketplaceTemplates.sourceHtml })
    .from(schema.marketplaceTemplates)
    .where(and(eq(schema.marketplaceTemplates.status, 'approved'), inArray(schema.marketplaceTemplates.templateId, wanted)));
  const defs: TemplateDef[] = [];
  for (const row of rows) {
    const def = marketplaceTemplateDef(row);
    if (def) defs.push(def);
  }
  return templateLookupWith(defs);
}

/** Every asset a render needs: clip media, custom fonts and image params of motion/scene templates. */
export function collectRenderAssetIds(doc: ProjectDoc, templates: TemplateLookup = templateLookupWith([])): string[] {
  const ids = new Set(collectAssetIds(doc));
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      if (clip.kind !== 'motion') continue;
      const def = templates.get(clip.templateId);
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

  const templates = await loadRenderTemplates(runtime.db, doc);
  const ids = collectRenderAssetIds(doc, templates);
  if (brand?.logoAssetId) ids.push(brand.logoAssetId);
  const assets = await loadAssets(runtime.db, opts.owner, ids);
  // Uploaded brand-kit fonts: bundled when readable; a missing font falls back (never fails the render).
  const fonts: CustomFontFace[] = [];
  for (const face of brand ? brandFontFaces(brand.kit) : []) {
    try {
      const row = (await loadAssets(runtime.db, opts.owner, [face.assetId])).get(face.assetId)!;
      assets.set(row.id, row);
      fonts.push(face);
    } catch {
      if (brand!.brand.headingFontFamily === face.family) brand!.brand.headingFontFamily = null;
      if (brand!.brand.bodyFontFamily === face.family) brand!.brand.bodyFontFamily = null;
    }
  }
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
      templates,
      unknownTemplates: 'error',
      ...(fonts.length ? { fonts } : {}),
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
    timeoutMs: opts.timeoutMs ?? renderTimeoutMs(runtime.env, Math.max(0, total - totalCutDuration(opts.doc.cuts, total)), opts.quality),
    workRoot: path.resolve(runtime.env.RENDER_WORKDIR),
  });
  return { ...result, warnings: project.warnings, brand, assets };
}
