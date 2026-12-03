/*
 * Brand kit → composer inputs, shared by the worker (export) and the web editor (preview) so the
 * preview shows exactly what the exported video will: the same corner logo overlay and the same
 * brand colours/fonts handed to templates.
 */
import { FONT_FAMILIES, type ProjectDoc } from '@tadvingari/shared';
import type { TemplateBrand } from '@tadvingari/templates';
import type { CustomFontFace } from './types';

export const LOGO_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type LogoPosition = (typeof LOGO_POSITIONS)[number];

/** Centre of the logo overlay per corner (percent of the frame). */
export const LOGO_POSITION_XY: Readonly<Record<LogoPosition, { x: number; y: number }>> = {
  'top-left': { x: 12, y: 7 },
  'top-right': { x: 88, y: 7 },
  'bottom-left': { x: 12, y: 93 },
  'bottom-right': { x: 88, y: 93 },
};

/** Ids of the overlay track/clip (stable, so preview rebuilds do not churn the DOM). */
export const BRAND_LOGO_TRACK_ID = 'brandlogo_track';
export const BRAND_LOGO_CLIP_ID = 'brandlogo_clip';

export interface LogoOverlay {
  assetId: string | null | undefined;
  /** The kit's `logoPosition`; no overlay when unset or unknown. */
  position: string | null | undefined;
}

function isLogoPosition(v: unknown): v is LogoPosition {
  return typeof v === 'string' && (LOGO_POSITIONS as readonly string[]).includes(v);
}

/**
 * Add the brand logo as a corner overlay (top-most image track, the whole `totalSec`) when the
 * kit sets a logo and a `logoPosition`. Returns the document unchanged otherwise.
 */
export function withLogoOverlay(doc: ProjectDoc, logo: LogoOverlay | null | undefined, totalSec: number): ProjectDoc {
  if (!logo?.assetId || !isLogoPosition(logo.position) || !(totalSec > 0)) return doc;
  const pos = LOGO_POSITION_XY[logo.position];
  const scale = doc.aspect === '16:9' ? 0.12 : 0.18;
  return {
    ...doc,
    tracks: [
      ...doc.tracks,
      {
        id: BRAND_LOGO_TRACK_ID,
        kind: 'image',
        clips: [
          {
            id: BRAND_LOGO_CLIP_ID,
            kind: 'image',
            assetId: logo.assetId,
            start: 0,
            duration: totalSec,
            fit: 'contain',
            transform: { x: pos.x, y: pos.y, scale, rotation: 0, opacity: 0.92 },
          },
        ],
      },
    ],
  };
}

/** Brand kit fields the template brand is derived from (DB row or API view). */
export interface BrandKitLike {
  colors?: readonly unknown[] | null;
  fonts?: {
    heading?: { family?: string | null; assetId?: string | null } | null;
    body?: { family?: string | null; assetId?: string | null } | null;
  } | null;
}

/** A built-in font family, or null. */
export function builtinFontFamily(family: string | undefined | null): string | null {
  return family && (FONT_FAMILIES as readonly string[]).includes(family) ? family : null;
}

const SAFE_FAMILY_RE = /^[\p{L}\p{N} _-]{1,64}$/u;

type KitFont = { family?: string | null; assetId?: string | null } | null | undefined;

/** The kit font's family when it can be rendered: a built-in family, or an uploaded font file. */
export function brandFontFamily(font: KitFont): string | null {
  const builtin = builtinFontFamily(font?.family);
  if (builtin) return builtin;
  const family = font?.family?.trim();
  return family && font?.assetId && SAFE_FAMILY_RE.test(family) ? family : null;
}

/**
 * Uploaded (non built-in) kit fonts the composer must bundle (`CompileOptions.fonts`), so the
 * kit's heading/body font is the same on every video of the business (roadmap: کیت برند).
 */
export function brandFontFaces(kit: BrandKitLike): CustomFontFace[] {
  const out: CustomFontFace[] = [];
  for (const font of [kit.fonts?.heading, kit.fonts?.body]) {
    const family = brandFontFamily(font);
    if (!family || builtinFontFamily(family) || !font?.assetId) continue;
    if (!out.some((f) => f.family === family)) out.push({ family, assetId: font.assetId });
  }
  return out;
}

/**
 * Template brand values of a kit: sanitised colours and heading/body fonts (built-in, or uploaded
 * ones that the caller bundles with `brandFontFaces`). `logoUrl` is
 * filled by the caller (a project path when rendering, the playback URL in the preview).
 */
export function brandFromKit(kit: BrandKitLike, logoUrl: string | null = null): TemplateBrand {
  const colors = (kit.colors ?? []).filter((c): c is string => typeof c === 'string' && c.length > 0 && c.length <= 64);
  return {
    colors,
    logoUrl,
    headingFontFamily: brandFontFamily(kit.fonts?.heading),
    bodyFontFamily: brandFontFamily(kit.fonts?.body),
  };
}
