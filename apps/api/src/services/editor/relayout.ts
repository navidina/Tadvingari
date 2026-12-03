import {
  aspectSize,
  createId,
  DEFAULT_TRANSFORM,
  emptyProjectDoc,
  type Aspect,
  type AssetKind,
  type Clip,
  type FitMode,
  type ProjectDoc,
  type Transform,
} from '@tadvingari/shared';
import { getTemplate } from '@tadvingari/templates';

/*
 * Pure ProjectDoc transforms used by the projects area:
 *  - `docFromAsset`: the MVP flow "upload a video → editor": a new document with the media on a track;
 *  - `changeAspect`: one-click 9:16 ↔ 1:1 ↔ 16:9 re-layout.
 */

export interface MediaInfo {
  kind: AssetKind;
  durationSec: number | null;
  width: number | null;
  height: number | null;
}

/** Image clips made from an uploaded picture last this long by default (seconds). */
export const DEFAULT_IMAGE_CLIP_SEC = 5;

/**
 * Fill the frame (`cover`) when the media's shape is close to the frame's, otherwise letterbox
 * (`contain`) so a landscape video in a vertical project is not cropped to a sliver.
 */
export function fitFor(aspect: Aspect, media: { width: number | null; height: number | null }): FitMode {
  if (!media.width || !media.height) return 'cover';
  const frame = aspectSize(aspect);
  const frameRatio = frame.width / frame.height;
  const mediaRatio = media.width / media.height;
  const diff = Math.abs(Math.log(mediaRatio / frameRatio));
  return diff <= Math.log(1.25) ? 'cover' : 'contain';
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** New document holding `asset` on a single track, sized to the media's duration. */
export function docFromAsset(assetId: string, media: MediaInfo, aspect: Aspect = '9:16'): ProjectDoc {
  const doc = emptyProjectDoc(aspect);
  if (media.kind === 'video') {
    const duration = round3(Math.max(0.1, media.durationSec ?? 0));
    doc.duration = duration;
    doc.tracks = [
      {
        id: createId('trk'),
        kind: 'video',
        clips: [
          {
            id: createId('clip'),
            kind: 'video',
            start: 0,
            duration,
            assetId,
            mediaStart: 0,
            speed: 1,
            volume: 1,
            fit: fitFor(aspect, media),
            transform: { ...DEFAULT_TRANSFORM },
          },
        ],
      },
    ];
  } else if (media.kind === 'image' || media.kind === 'logo') {
    doc.duration = DEFAULT_IMAGE_CLIP_SEC;
    doc.tracks = [
      {
        id: createId('trk'),
        kind: 'image',
        clips: [
          {
            id: createId('clip'),
            kind: 'image',
            start: 0,
            duration: DEFAULT_IMAGE_CLIP_SEC,
            assetId,
            fit: fitFor(aspect, media),
            transform: { ...DEFAULT_TRANSFORM },
            kenBurns: media.kind === 'image',
          },
        ],
      },
    ];
  } else if (media.kind === 'audio') {
    const duration = round3(Math.max(0.1, media.durationSec ?? 0));
    doc.duration = duration;
    doc.tracks = [
      {
        id: createId('trk'),
        kind: 'audio',
        clips: [{ id: createId('clip'), kind: 'audio', start: 0, duration, assetId, mediaStart: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0 }],
      },
    ];
  } else {
    throw new Error(`asset kind ${media.kind} cannot start a project`);
  }
  return doc;
}

/**
 * Safe area (in % of the frame) for overlays per aspect. Vertical videos keep text out of the top
 * strip and the bottom ~20 % where Reels/Stories draw their UI.
 */
export const SAFE_AREAS: Record<Aspect, { xMin: number; xMax: number; yMin: number; yMax: number }> = {
  '9:16': { xMin: 8, xMax: 92, yMin: 12, yMax: 80 },
  '1:1': { xMin: 6, xMax: 94, yMin: 6, yMax: 94 },
  '16:9': { xMin: 5, xMax: 95, yMin: 6, yMax: 94 },
};

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** True for a media clip that fills the frame (centred, unscaled or zoomed in). */
function isFullFrame(t: Transform): boolean {
  return Math.abs(t.x - 50) < 0.5 && Math.abs(t.y - 50) < 0.5 && t.scale >= 0.999 && Math.abs(t.rotation % 360) < 0.01;
}

/**
 * Map an overlay position from one frame to another. Positions are relative (%), so a centred
 * element stays centred; elements near an edge keep their side but move inside the target's
 * safe area. The distance from the centre is preserved proportionally to the safe-area extent.
 */
function remapAxis(v: number, fromMin: number, fromMax: number, toMin: number, toMax: number): number {
  if (v === 50) return 50;
  if (v < 50) {
    const span = 50 - fromMin;
    const rel = span > 0 ? (50 - v) / span : 0;
    return clamp(50 - rel * (50 - toMin), toMin, 50);
  }
  const span = fromMax - 50;
  const rel = span > 0 ? (v - 50) / span : 0;
  return clamp(50 + rel * (toMax - 50), 50, toMax);
}

function remapTransform(t: Transform, from: Aspect, to: Aspect): Transform {
  const a = SAFE_AREAS[from];
  const b = SAFE_AREAS[to];
  return {
    ...t,
    x: round3(remapAxis(t.x, a.xMin, a.xMax, b.xMin, b.xMax)),
    y: round3(remapAxis(t.y, a.yMin, a.yMax, b.yMin, b.yMax)),
  };
}

export interface AspectChangeWarning {
  clipId: string;
  code: 'TEMPLATE_ASPECT_UNSUPPORTED';
  templateId: string;
  messageFa: string;
}

export interface AspectChangeResult {
  doc: ProjectDoc;
  warnings: AspectChangeWarning[];
}

/**
 * Re-layout a document for another aspect ratio (never mutates the input):
 * - full-frame video/image clips re-pick `cover`/`contain` for the new frame when the media size is known;
 * - overlays (text, positioned images/videos) move proportionally into the new frame's safe area;
 * - motion templates that do not support the new aspect are kept but reported as warnings;
 * - captions, timing, audio and cuts are unchanged.
 */
export function changeAspect(doc: ProjectDoc, aspect: Aspect, media: ReadonlyMap<string, { width: number | null; height: number | null }> = new Map()): AspectChangeResult {
  const from = doc.aspect;
  const out = structuredClone(doc) as ProjectDoc;
  out.aspect = aspect;
  const warnings: AspectChangeWarning[] = [];
  if (from === aspect) return { doc: out, warnings };
  for (const track of out.tracks) {
    track.clips = track.clips.map((clip): Clip => {
      switch (clip.kind) {
        case 'video':
        case 'image': {
          if (isFullFrame(clip.transform)) {
            const info = media.get(clip.assetId);
            return info ? { ...clip, fit: fitFor(aspect, info) } : clip;
          }
          return { ...clip, transform: remapTransform(clip.transform, from, aspect) };
        }
        case 'text':
          return { ...clip, transform: remapTransform(clip.transform, from, aspect) };
        case 'motion': {
          const def = getTemplate(clip.templateId);
          if (def && !def.meta.aspects.includes(aspect)) {
            warnings.push({
              clipId: clip.id,
              code: 'TEMPLATE_ASPECT_UNSUPPORTED',
              templateId: clip.templateId,
              messageFa: `قالب «${def.meta.nameFa}» برای این نسبت تصویر طراحی نشده است؛ پیش‌نمایش را بررسی کنید.`,
            });
          }
          return clip;
        }
        case 'audio':
          return clip;
      }
    });
  }
  return { doc: out, warnings };
}
