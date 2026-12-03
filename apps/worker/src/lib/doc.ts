import { and, asc, eq, isNotNull, schema, sql, type DbOrTx } from '@tadvingari/db';
import {
  createId,
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  type Aspect,
  type AudioClip,
  type Clip,
  type ImageClip,
  type MotionClip,
  type MotionParamValue,
  type ProjectDoc,
  type TextClip,
  type TextStyle,
  type Track,
  type TrackKind,
  type Transition,
  type TransitionType,
  type VideoClip,
} from '@tadvingari/shared';

/*
 * Small, typed builders for project documents produced by AI jobs (director, text-to-video,
 * long-to-shorts, cover). Every builder returns schema-valid clips; `finalizeDoc` validates.
 */

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function transition(type: TransitionType | null | undefined, duration = 0.5): Transition | undefined {
  return type && type !== 'none' ? { type, duration } : undefined;
}

export function newDoc(aspect: Aspect, background = '#000000'): ProjectDoc {
  return { schemaVersion: 1, aspect, fps: 30, duration: 0, background, tracks: [] };
}

export function track(kind: TrackKind, clips: Clip[]): Track {
  return { id: createId('trk'), kind, clips };
}

export function videoClip(input: {
  assetId: string;
  start: number;
  duration: number;
  mediaStart?: number;
  volume?: number;
  transitionIn?: TransitionType | null;
}): VideoClip {
  const t = transition(input.transitionIn);
  return {
    id: createId('clip'),
    kind: 'video',
    assetId: input.assetId,
    start: r3(input.start),
    duration: r3(input.duration),
    mediaStart: r3(input.mediaStart ?? 0),
    speed: 1,
    volume: input.volume ?? 1,
    fit: 'cover',
    transform: { ...DEFAULT_TRANSFORM },
    ...(t ? { transitionIn: t } : {}),
  };
}

export function imageClip(input: { assetId: string; start: number; duration: number; kenBurns?: boolean; fit?: 'cover' | 'contain'; transitionIn?: TransitionType | null }): ImageClip {
  const t = transition(input.transitionIn);
  return {
    id: createId('clip'),
    kind: 'image',
    assetId: input.assetId,
    start: r3(input.start),
    duration: r3(input.duration),
    fit: input.fit ?? 'cover',
    transform: { ...DEFAULT_TRANSFORM },
    kenBurns: input.kenBurns ?? true,
    ...(t ? { transitionIn: t } : {}),
  };
}

export function audioClip(input: { assetId: string; start: number; duration: number; mediaStart?: number; volume?: number; fadeIn?: number; fadeOut?: number }): AudioClip {
  return {
    id: createId('clip'),
    kind: 'audio',
    assetId: input.assetId,
    start: r3(input.start),
    duration: r3(input.duration),
    mediaStart: r3(input.mediaStart ?? 0),
    speed: 1,
    volume: input.volume ?? 1,
    fadeIn: input.fadeIn ?? 0,
    fadeOut: input.fadeOut ?? 0,
  };
}

export function textClip(input: {
  text: string;
  start: number;
  duration: number;
  y?: number;
  style?: Partial<TextStyle>;
  animation?: string;
  transitionIn?: TransitionType | null;
}): TextClip {
  const t = transition(input.transitionIn);
  return {
    id: createId('clip'),
    kind: 'text',
    text: input.text,
    start: r3(input.start),
    duration: r3(input.duration),
    style: { ...DEFAULT_TEXT_STYLE, ...input.style },
    animation: input.animation ?? 'slide-up',
    transform: { ...DEFAULT_TRANSFORM, y: input.y ?? 50 },
    ...(t ? { transitionIn: t } : {}),
  };
}

export function motionClip(input: {
  templateId: string;
  start: number;
  duration: number;
  params?: Record<string, MotionParamValue>;
  transitionIn?: TransitionType | null;
}): MotionClip {
  const t = transition(input.transitionIn);
  return {
    id: createId('clip'),
    kind: 'motion',
    templateId: input.templateId,
    start: r3(input.start),
    duration: r3(input.duration),
    params: { ...(input.params ?? {}) },
    ...(t ? { transitionIn: t } : {}),
  };
}

/** Add non-empty tracks to a doc in z-order (first = back). */
export function withTracks(doc: ProjectDoc, tracks: Track[]): ProjectDoc {
  return { ...doc, tracks: [...doc.tracks, ...tracks.filter((t) => t.clips.length > 0)] };
}

export interface MusicPick {
  assetId: string;
  durationSec: number | null;
  title: string;
}

/**
 * A ready, licensed track from the system music library for `mood` (falls back to any mood).
 * Premium tracks only when the plan allows them. Deterministic per `seed`.
 */
export async function pickMusic(db: DbOrTx, mood: string | null | undefined, opts: { allowPremium: boolean; seed?: string }): Promise<MusicPick | null> {
  const base = [eq(schema.musicTracks.active, true), isNotNull(schema.musicTracks.assetId), eq(schema.musicTracks.kind, 'music'), eq(schema.assets.status, 'ready')];
  if (!opts.allowPremium) base.push(eq(schema.musicTracks.premium, false));
  const query = (withMood: boolean) =>
    db
      .select({ assetId: schema.musicTracks.assetId, durationSec: schema.assets.durationSec, title: schema.musicTracks.title })
      .from(schema.musicTracks)
      .innerJoin(schema.assets, eq(schema.assets.id, schema.musicTracks.assetId))
      .where(and(...base, ...(withMood && mood ? [eq(schema.musicTracks.mood, mood)] : []), sql`${schema.assets.deletedAt} is null`))
      .orderBy(asc(schema.musicTracks.slug))
      .limit(50);
  let rows = mood ? await query(true) : [];
  if (!rows.length) rows = await query(false);
  if (!rows.length) return null;
  const seed = opts.seed ?? '';
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const row = rows[h % rows.length]!;
  return { assetId: row.assetId!, durationSec: row.durationSec, title: row.title };
}

/** Background music clip under the whole video (quiet, faded). Loops are not needed: clipped to length. */
export function musicTrack(music: MusicPick, totalSec: number, volume = 0.25): Track {
  const duration = music.durationSec ? Math.min(totalSec, music.durationSec) : totalSec;
  return track('audio', [audioClip({ assetId: music.assetId, start: 0, duration, volume, fadeIn: 0.5, fadeOut: Math.min(1.5, duration / 4) })]);
}
