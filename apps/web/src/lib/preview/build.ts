import { brandFontFaces, brandFromKit, buildPreviewDocument, withLogoOverlay, type AssetSource, type BrandKitLike, type PreviewDocument } from '@tadvingari/composer';
import { collectAssetIds, computeContentDuration, type ProjectDoc } from '@tadvingari/shared';
import { getTemplate } from '@tadvingari/templates';
import { templateAssetParams } from '@tadvingari/templates';
import { HF_STATIC_BASE } from './constants';

/** Playback URL + type of an asset the preview references (from `POST /v1/assets/urls`). */
export interface PreviewAssetUrl {
  url: string | null;
  mime: string;
  durationSec?: number | null;
}

export type PreviewAssetMap = Readonly<Record<string, PreviewAssetUrl>>;

/** 1×1 transparent GIF used for images whose URL is not known (yet). */
const BLANK_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/**
 * The project's brand kit (`doc.brandKitId`) as the preview needs it. The render applies the same
 * values (worker: logo overlay + template brand), so the preview stays WYSIWYG.
 */
export interface PreviewBrandKit extends BrandKitLike {
  logoAssetId: string | null;
  logoPosition: string | null;
}

/**
 * Every asset id the preview needs a URL for: media clips, custom fonts, template image params and
 * the brand kit logo and uploaded fonts.
 */
export function previewAssetIds(doc: ProjectDoc, brandKit?: PreviewBrandKit | null): string[] {
  const ids = new Set(collectAssetIds(doc));
  if (brandKit?.logoAssetId) ids.add(brandKit.logoAssetId);
  // Uploaded brand-kit fonts (bundled exactly as the export does).
  if (brandKit) for (const f of brandFontFaces(brandKit)) ids.add(f.assetId);
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      if (clip.kind !== 'motion') continue;
      const def = getTemplate(clip.templateId);
      if (!def) continue;
      for (const key of templateAssetParams(def)) {
        const v = clip.params[key];
        if (typeof v === 'string' && v) ids.add(v);
      }
    }
  }
  return [...ids];
}

/** Ids referenced by the document that have no playable URL in `assets` yet. */
export function missingAssetIds(doc: ProjectDoc, assets: PreviewAssetMap, brandKit?: PreviewBrandKit | null): string[] {
  return previewAssetIds(doc, brandKit).filter((id) => !assets[id]?.url);
}

export interface EditorPreviewOptions {
  assets: PreviewAssetMap;
  /** Free plan: show the same watermark the 720p export will carry (WYSIWYG). */
  watermark: boolean;
  staticBaseUrl?: string;
  /** Brand kit of the project: logo overlay + brand colours/fonts, exactly as the export. */
  brandKit?: PreviewBrandKit | null;
}

/**
 * Compile the document into a self-contained preview HTML (runtime, GSAP and fonts load from our
 * origin). Unknown assets resolve to an inert source so a slow URL lookup never breaks the
 * preview; the caller rebuilds once `missingAssetIds` is empty.
 */
export function buildEditorPreview(doc: ProjectDoc, opts: EditorPreviewOptions): PreviewDocument {
  const kit = opts.brandKit ?? null;
  const total = Math.max(doc.duration, computeContentDuration(doc));
  const withLogo = kit ? withLogoOverlay(doc, { assetId: kit.logoAssetId, position: kit.logoPosition }, total) : doc;
  const brand = kit ? brandFromKit(kit, kit.logoAssetId ? (opts.assets[kit.logoAssetId]?.url ?? null) : null) : undefined;
  const fonts = kit ? brandFontFaces(kit).filter((f) => opts.assets[f.assetId]?.url) : [];
  return buildPreviewDocument(withLogo, {
    quality: '720p',
    ...(fonts.length ? { fonts } : {}),
    watermark: opts.watermark,
    staticBaseUrl: opts.staticBaseUrl ?? HF_STATIC_BASE,
    ...(brand ? { brand } : {}),
    resolveAsset: (assetId): AssetSource => {
      const a = opts.assets[assetId];
      if (a?.url) return { kind: 'url', url: a.url, mime: a.mime, durationSec: a.durationSec ?? null };
      return { kind: 'url', url: BLANK_IMAGE, mime: a?.mime ?? 'image/gif', durationSec: null };
    },
  });
}
