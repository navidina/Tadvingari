import {
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  defaultParams,
  type AudioClip,
  type Clip,
  type ImageClip,
  type MotionClip,
  type TemplateMeta,
  type TextClip,
  type TextStyle,
  type VideoClip,
} from '@tadvingari/shared';
import { DEFAULT_STILL_DURATION, MIN_CLIP_DURATION } from './constants';
import { newIdFrom, type TimelineContext } from './context';
import { roundTime } from './time';

/** A media library item the timeline can place (subset of the asset DTO). */
export interface TimelineAsset {
  id: string;
  kind: 'video' | 'image' | 'audio';
  nameFa: string;
  /** Media length in seconds (video/audio); null when not probed yet. */
  duration?: number | null;
  thumbnailUrl?: string | null;
}

/** Payload carried by drag & drop from the media library / template gallery onto the timeline. */
export type TimelineDragItem =
  | { type: 'asset'; assetId: string }
  | { type: 'template'; templateId: string }
  | { type: 'text'; text?: string; style?: Partial<TextStyle> };

export interface ClipSources {
  assets?: readonly TimelineAsset[];
  templates?: readonly TemplateMeta[];
}

const DEFAULT_MEDIA_DURATION = 5;

function mediaLength(asset: TimelineAsset): number {
  const d = asset.duration;
  return d && Number.isFinite(d) && d >= MIN_CLIP_DURATION ? roundTime(d) : DEFAULT_MEDIA_DURATION;
}

export function createClipFromAsset(asset: TimelineAsset, start: number, ctx?: TimelineContext): VideoClip | ImageClip | AudioClip {
  const base = { id: newIdFrom(ctx, 'clp'), start: roundTime(Math.max(0, start)) };
  switch (asset.kind) {
    case 'video':
      return { ...base, kind: 'video', assetId: asset.id, duration: mediaLength(asset), mediaStart: 0, speed: 1, volume: 1, fit: 'cover', transform: { ...DEFAULT_TRANSFORM } };
    case 'audio':
      return { ...base, kind: 'audio', assetId: asset.id, duration: mediaLength(asset), mediaStart: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0 };
    case 'image':
      return { ...base, kind: 'image', assetId: asset.id, duration: DEFAULT_STILL_DURATION, fit: 'cover', transform: { ...DEFAULT_TRANSFORM } };
  }
}

/** Motion clip from a `motion` or `scene` template with its default params. */
export function createMotionClip(meta: TemplateMeta, start: number, ctx?: TimelineContext): MotionClip {
  return {
    id: newIdFrom(ctx, 'clp'),
    kind: 'motion',
    start: roundTime(Math.max(0, start)),
    duration: roundTime(Math.max(MIN_CLIP_DURATION, meta.defaultDuration)),
    templateId: meta.id,
    params: defaultParams(meta),
  };
}

export const DEFAULT_TEXT_FA = 'متن خود را بنویسید';

export function createTextClip(input: { start: number; text?: string; style?: Partial<TextStyle>; duration?: number }, ctx?: TimelineContext): TextClip {
  return {
    id: newIdFrom(ctx, 'clp'),
    kind: 'text',
    start: roundTime(Math.max(0, input.start)),
    duration: roundTime(input.duration ?? DEFAULT_STILL_DURATION),
    text: input.text ?? DEFAULT_TEXT_FA,
    style: { ...DEFAULT_TEXT_STYLE, ...input.style },
    animation: 'fade',
    transform: { ...DEFAULT_TRANSFORM },
  };
}

/** Build the clip a dropped item represents; null when the asset/template is unknown or not placeable. */
export function createClipFromDragItem(item: TimelineDragItem, start: number, sources: ClipSources, ctx?: TimelineContext): Clip | null {
  switch (item.type) {
    case 'asset': {
      const asset = sources.assets?.find((a) => a.id === item.assetId);
      return asset ? createClipFromAsset(asset, start, ctx) : null;
    }
    case 'template': {
      const meta = sources.templates?.find((t) => t.id === item.templateId);
      if (!meta || meta.kind === 'caption') return null;
      return createMotionClip(meta, start, ctx);
    }
    case 'text': {
      const input: { start: number; text?: string; style?: Partial<TextStyle> } = { start };
      if (item.text !== undefined) input.text = item.text;
      if (item.style) input.style = item.style;
      return createTextClip(input, ctx);
    }
  }
}
