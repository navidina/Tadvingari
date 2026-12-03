import {
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  type AudioClip,
  type ImageClip,
  type MotionClip,
  type ProjectDoc,
  type TextClip,
  type Track,
  type VideoClip,
} from '@tadvingari/shared';
import { sequentialIds, type TimelineContext } from '../context';

export function video(id: string, start: number, duration: number, extra: Partial<VideoClip> = {}): VideoClip {
  return { id, kind: 'video', start, duration, assetId: 'vid', mediaStart: 0, speed: 1, volume: 1, fit: 'cover', transform: { ...DEFAULT_TRANSFORM }, ...extra };
}
export function audio(id: string, start: number, duration: number, extra: Partial<AudioClip> = {}): AudioClip {
  return { id, kind: 'audio', start, duration, assetId: 'music', mediaStart: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, ...extra };
}
export function image(id: string, start: number, duration: number, extra: Partial<ImageClip> = {}): ImageClip {
  return { id, kind: 'image', start, duration, assetId: 'img', fit: 'cover', transform: { ...DEFAULT_TRANSFORM }, ...extra };
}
export function text(id: string, start: number, duration: number, extra: Partial<TextClip> = {}): TextClip {
  return { id, kind: 'text', start, duration, text: 'سلام', style: { ...DEFAULT_TEXT_STYLE }, animation: 'fade', transform: { ...DEFAULT_TRANSFORM }, ...extra };
}
export function motion(id: string, start: number, duration: number): MotionClip {
  return { id, kind: 'motion', start, duration, templateId: 'motion.title', params: { title: 'حراج' } };
}

export function doc(tracks: Track[], extra: Partial<ProjectDoc> = {}): ProjectDoc {
  return { schemaVersion: 1, aspect: '9:16', fps: 30, duration: 0, background: '#000', tracks, ...extra };
}

/**
 * Standard fixture (z-order back→front):
 *   a1 audio  [music 0–20]
 *   v1 video  [v1a 0–4][v1b 4–8]      [v1c 10–12]
 *   i1 image  [img1 2–5]
 *   t1 text   [txt1 1–3]
 */
export function fixture(): ProjectDoc {
  return doc(
    [
      { id: 'a1', kind: 'audio', clips: [audio('music', 0, 20)] },
      {
        id: 'v1',
        kind: 'video',
        clips: [video('v1a', 0, 4, { mediaStart: 1 }), video('v1b', 4, 4, { mediaStart: 6 }), video('v1c', 10, 2)],
      },
      { id: 'i1', kind: 'image', clips: [image('img1', 2, 3)] },
      { id: 't1', kind: 'text', clips: [text('txt1', 1, 2)] },
    ],
    {
      duration: 20,
      captions: {
        styleId: 'caption.basic',
        position: 'bottom',
        fontScale: 1,
        enabled: true,
        segments: [{ id: 's1', start: 0.5, end: 2.25, words: [{ text: 'سلام', start: 0.5, end: 2.25 }] }],
      },
    },
  );
}

/** Media lengths: vid = 30 s, music = 25 s. */
export function ctx(): TimelineContext {
  const lengths: Record<string, number> = { vid: 30, music: 25 };
  return { mediaDuration: (id) => lengths[id] ?? null, newId: sequentialIds() };
}

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

export function clip(d: ProjectDoc, id: string) {
  for (const t of d.tracks) for (const c of t.clips) if (c.id === id) return { ...c, trackId: t.id };
  throw new Error(`no clip ${id}`);
}

export function trackClipIds(d: ProjectDoc, trackId: string): string[] {
  return d.tracks.find((t) => t.id === trackId)!.clips.map((c) => c.id);
}
