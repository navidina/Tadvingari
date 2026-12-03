import { buildPreviewDocument, type AssetSource, type PreviewDocument } from '@tadvingari/composer';
import { collectAssetIds, type ProjectDoc } from '@tadvingari/shared';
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

/** Every asset id the preview needs a URL for: media clips, custom fonts and template image params. */
export function previewAssetIds(doc: ProjectDoc): string[] {
  const ids = new Set(collectAssetIds(doc));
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
export function missingAssetIds(doc: ProjectDoc, assets: PreviewAssetMap): string[] {
  return previewAssetIds(doc).filter((id) => !assets[id]?.url);
}

export interface EditorPreviewOptions {
  assets: PreviewAssetMap;
  /** Free plan: show the same watermark the 720p export will carry (WYSIWYG). */
  watermark: boolean;
  staticBaseUrl?: string;
}

/**
 * Compile the document into a self-contained preview HTML (runtime, GSAP and fonts load from our
 * origin). Unknown assets resolve to an inert source so a slow URL lookup never breaks the
 * preview; the caller rebuilds once `missingAssetIds` is empty.
 */
export function buildEditorPreview(doc: ProjectDoc, opts: EditorPreviewOptions): PreviewDocument {
  return buildPreviewDocument(doc, {
    quality: '720p',
    watermark: opts.watermark,
    staticBaseUrl: opts.staticBaseUrl ?? HF_STATIC_BASE,
    resolveAsset: (assetId): AssetSource => {
      const a = opts.assets[assetId];
      if (a?.url) return { kind: 'url', url: a.url, mime: a.mime, durationSec: a.durationSec ?? null };
      return { kind: 'url', url: BLANK_IMAGE, mime: a?.mime ?? 'image/gif', durationSec: null };
    },
  });
}
