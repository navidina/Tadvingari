import {
  isClipAllowedOnTrack,
  PROJECT_LIMITS,
  type Clip,
  type FitMode,
  type MotionParamValue,
  type ProjectDoc,
  type TextStyle,
  type Track,
  type Transform,
  type Transition,
} from '@tadvingari/shared';
import { EPS, MIN_CLIP_DURATION, SPEED_MAX, SPEED_MIN, TRANSITION_MAX, VOLUME_MAX } from './constants';
import { newIdFrom, type TimelineContext } from './context';
import { fitClipEffects } from './effects';
import { fail, success, type TimelineResult } from './errors';
import {
  exceedsClipLimit,
  isRangeFree,
  neighbours,
  resolveTrackClips,
  withTracks,
  type CollisionMode,
} from './placement';
import { clipEnd, findClip, findTrack, isTimedMedia, sourceSpan, trackKindsForClip } from './query';
import { clamp, roundTime } from './time';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

type Locations = Map<string, { trackIndex: number; clip: Clip }>;

function locate(doc: ProjectDoc, clipIds: readonly string[]): Locations | null {
  const wanted = new Set(clipIds);
  const out: Locations = new Map();
  doc.tracks.forEach((track, trackIndex) => {
    for (const clip of track.clips) if (wanted.has(clip.id)) out.set(clip.id, { trackIndex, clip });
  });
  return out.size === wanted.size && wanted.size > 0 ? out : null;
}

function anyLocked(doc: ProjectDoc, locs: Locations): boolean {
  for (const { trackIndex } of locs.values()) if (doc.tracks[trackIndex]!.locked) return true;
  return false;
}

/** Replace one clip in place (same track), resolving collisions for that track. */
function replaceClip(
  doc: ProjectDoc,
  trackIndex: number,
  clip: Clip,
  mode: CollisionMode | 'none',
): TimelineResult {
  const track = doc.tracks[trackIndex]!;
  let clips = track.clips.map((c) => (c.id === clip.id ? clip : c));
  if (mode !== 'none') {
    const resolved = resolveTrackClips(clips, new Set([clip.id]), mode);
    if (!resolved) return fail('OVERLAP');
    clips = resolved;
  }
  const tracks = [...doc.tracks];
  tracks[trackIndex] = { ...track, clips };
  return success(withTracks(doc, tracks));
}

/** Maximum end for a timed media clip given its media length (Infinity when unknown). */
function mediaMaxEnd(clip: Clip, ctx?: TimelineContext): number {
  if (!isTimedMedia(clip)) return Infinity;
  const len = ctx?.mediaDuration?.(clip.assetId);
  if (len === null || len === undefined || !Number.isFinite(len)) return Infinity;
  return clip.start + Math.max(0, len - clip.mediaStart) / clip.speed;
}

// ---------------------------------------------------------------------------
// Insert
// ---------------------------------------------------------------------------

export interface InsertClipInput {
  clip: Clip;
  /** Target track. When omitted, the front-most compatible unlocked track with room is used, else a new track is created. */
  trackId?: string;
  collision?: CollisionMode;
}

/** Insert a new clip. `created` = [clipId] (+ the new track id when one was created). */
export function insertClip(doc: ProjectDoc, input: InsertClipInput, ctx?: TimelineContext): TimelineResult {
  const clip = fitClipEffects({ ...input.clip, start: roundTime(Math.max(0, input.clip.start)) });
  if (clip.duration < MIN_CLIP_DURATION - EPS) return fail('TOO_SHORT');
  const mode = input.collision ?? 'push';
  const tracks = [...doc.tracks];
  let trackIndex: number;
  const created = [clip.id];

  if (input.trackId) {
    const found = findTrack(doc, input.trackId);
    if (!found) return fail('NOT_FOUND');
    if (found.track.locked) return fail('TRACK_LOCKED');
    if (!isClipAllowedOnTrack(found.track.kind, clip.kind)) return fail('INCOMPATIBLE_TRACK');
    trackIndex = found.index;
  } else {
    const kinds = trackKindsForClip(clip.kind);
    trackIndex = -1;
    for (let i = tracks.length - 1; i >= 0; i--) {
      const t = tracks[i]!;
      if (!t.locked && kinds.includes(t.kind) && isRangeFree(t, clip.start, clip.duration)) {
        trackIndex = i;
        break;
      }
    }
    if (trackIndex === -1) {
      if (tracks.length >= PROJECT_LIMITS.maxTracks) return fail('TRACK_LIMIT');
      const track: Track = { id: newIdFrom(ctx, 'trk'), kind: kinds[0]!, clips: [] };
      // Audio tracks go to the back (index 0 renders behind); visual tracks to the front.
      if (track.kind === 'audio') {
        tracks.unshift(track);
        trackIndex = 0;
      } else {
        tracks.push(track);
        trackIndex = tracks.length - 1;
      }
      created.push(track.id);
    }
  }

  const track = tracks[trackIndex]!;
  const resolved = resolveTrackClips([...track.clips, clip], new Set([clip.id]), mode);
  if (!resolved) return fail('OVERLAP');
  if (exceedsClipLimit(resolved)) return fail('CLIP_LIMIT');
  tracks[trackIndex] = { ...track, clips: resolved };
  return success(withTracks(doc, tracks), { created, selection: [clip.id] });
}

// ---------------------------------------------------------------------------
// Move
// ---------------------------------------------------------------------------

export interface MoveClipsInput {
  clipIds: readonly string[];
  /** Seconds to shift every clip by (clamped so no clip starts before 0). */
  deltaTime: number;
  /** Clip whose track is changed to `targetTrackId`; the others keep the same track offset. */
  primaryClipId?: string;
  targetTrackId?: string;
  collision?: CollisionMode;
}

/** Move one or more clips in time and/or across compatible tracks. */
export function moveClips(doc: ProjectDoc, input: MoveClipsInput): TimelineResult {
  const locs = locate(doc, input.clipIds);
  if (!locs) return fail('NOT_FOUND');
  if (anyLocked(doc, locs)) return fail('TRACK_LOCKED');
  const mode = input.collision ?? 'push';

  let trackOffset = 0;
  if (input.targetTrackId) {
    const primary = locs.get(input.primaryClipId ?? input.clipIds[0]!);
    const target = findTrack(doc, input.targetTrackId);
    if (!primary || !target) return fail('NOT_FOUND');
    trackOffset = target.index - primary.trackIndex;
  }

  let minStart = Infinity;
  for (const { clip } of locs.values()) minStart = Math.min(minStart, clip.start);
  const delta = roundTime(Math.max(input.deltaTime, -minStart));
  if (Math.abs(delta) < EPS && trackOffset === 0) return fail('NOTHING_TO_DO');

  const moved = new Map<number, Clip[]>();
  for (const { trackIndex, clip } of locs.values()) {
    const dest = trackIndex + trackOffset;
    const destTrack = doc.tracks[dest];
    if (!destTrack) return fail('INCOMPATIBLE_TRACK');
    if (destTrack.locked) return fail('TRACK_LOCKED');
    if (!isClipAllowedOnTrack(destTrack.kind, clip.kind)) return fail('INCOMPATIBLE_TRACK');
    const list = moved.get(dest) ?? [];
    list.push({ ...clip, start: roundTime(clip.start + delta) });
    moved.set(dest, list);
  }

  const ids = new Set(input.clipIds);
  const tracks = doc.tracks.map((t) => (t.clips.some((c) => ids.has(c.id)) ? { ...t, clips: t.clips.filter((c) => !ids.has(c.id)) } : t));
  for (const [dest, clips] of moved) {
    const track = tracks[dest]!;
    const resolved = resolveTrackClips([...track.clips, ...clips], ids, mode);
    if (!resolved) return fail('OVERLAP');
    if (exceedsClipLimit(resolved)) return fail('CLIP_LIMIT');
    tracks[dest] = { ...track, clips: resolved };
  }
  return success(withTracks(doc, tracks), { selection: [...input.clipIds] });
}

// ---------------------------------------------------------------------------
// Trim
// ---------------------------------------------------------------------------

export interface TrimClipInput {
  clipId: string;
  edge: 'start' | 'end';
  /** Desired timeline time of the edge (clamped to neighbours, media bounds and min length). */
  time: number;
}

/** Computes the clamped edge time a trim would produce, without changing the document. */
export function trimBounds(doc: ProjectDoc, clipId: string, edge: 'start' | 'end', ctx?: TimelineContext): { min: number; max: number } | null {
  const loc = findClip(doc, clipId);
  if (!loc) return null;
  const { clip, track } = loc;
  const { prevEnd, nextStart } = neighbours(track, clip);
  const end = clipEnd(clip);
  if (edge === 'start') {
    let min = prevEnd;
    if (isTimedMedia(clip)) min = Math.max(min, clip.start - clip.mediaStart / clip.speed);
    return { min: roundTime(Math.max(0, min)), max: roundTime(end - MIN_CLIP_DURATION) };
  }
  return {
    min: roundTime(clip.start + MIN_CLIP_DURATION),
    max: roundTime(Math.min(nextStart, mediaMaxEnd(clip, ctx))),
  };
}

/**
 * Trim a clip edge. Dragging the start edge of a video/audio clip moves its in-point
 * (`mediaStart`) so the picture stays anchored; the edge is clamped to the previous/next clip,
 * to the start/end of the source media and to the minimum clip length.
 */
export function trimClip(doc: ProjectDoc, input: TrimClipInput, ctx?: TimelineContext): TimelineResult {
  const loc = findClip(doc, input.clipId);
  if (!loc) return fail('NOT_FOUND');
  if (loc.track.locked) return fail('TRACK_LOCKED');
  const bounds = trimBounds(doc, input.clipId, input.edge, ctx)!;
  if (bounds.max < bounds.min - EPS) return fail('TOO_SHORT');
  const t = roundTime(clamp(input.time, bounds.min, bounds.max));
  const { clip } = loc;
  let next: Clip;
  if (input.edge === 'start') {
    if (Math.abs(t - clip.start) < EPS) return fail('NOTHING_TO_DO');
    const shift = t - clip.start;
    next = { ...clip, start: t, duration: roundTime(clip.duration - shift) };
    if (isTimedMedia(clip) && isTimedMedia(next)) next.mediaStart = roundTime(Math.max(0, clip.mediaStart + shift * clip.speed));
  } else {
    if (Math.abs(t - clipEnd(clip)) < EPS) return fail('NOTHING_TO_DO');
    next = { ...clip, duration: roundTime(t - clip.start) };
  }
  return replaceClip(doc, loc.trackIndex, fitClipEffects(next), 'none');
}

// ---------------------------------------------------------------------------
// Split
// ---------------------------------------------------------------------------

export interface SplitClipsInput {
  time: number;
  /** Clips to split; default = every clip under `time` on unlocked tracks. */
  clipIds?: readonly string[];
}

/** Split clips at `time`. `created`/`selection` = the right-hand parts. */
export function splitClips(doc: ProjectDoc, input: SplitClipsInput, ctx?: TimelineContext): TimelineResult {
  const t = roundTime(input.time);
  const filter = input.clipIds ? new Set(input.clipIds) : null;
  let sawLocked = false;
  const created: string[] = [];
  const tracks = doc.tracks.map((track) => {
    let changed = false;
    const clips: Clip[] = [];
    for (const clip of track.clips) {
      const eligible = (!filter || filter.has(clip.id)) && clip.start + MIN_CLIP_DURATION <= t + EPS && clipEnd(clip) - MIN_CLIP_DURATION >= t - EPS;
      if (!eligible) {
        clips.push(clip);
        continue;
      }
      if (track.locked) {
        sawLocked = true;
        clips.push(clip);
        continue;
      }
      changed = true;
      const leftDur = roundTime(t - clip.start);
      const rightDur = roundTime(clipEnd(clip) - t);
      const left: Clip = { ...clip, duration: leftDur };
      delete left.transitionOut;
      const right: Clip = { ...clip, id: newIdFrom(ctx, 'clp'), start: t, duration: rightDur };
      delete right.transitionIn;
      if (isTimedMedia(clip) && isTimedMedia(right)) right.mediaStart = roundTime(clip.mediaStart + leftDur * clip.speed);
      if (left.kind === 'audio') left.fadeOut = 0;
      if (right.kind === 'audio') right.fadeIn = 0;
      created.push(right.id);
      clips.push(fitClipEffects(left), fitClipEffects(right));
    }
    return changed ? { ...track, clips } : track;
  });
  if (created.length === 0) return fail(sawLocked ? 'TRACK_LOCKED' : 'NOT_SPLITTABLE');
  if (tracks.some((tr) => exceedsClipLimit(tr.clips))) return fail('CLIP_LIMIT');
  return success(withTracks(doc, tracks), { created, selection: created });
}

// ---------------------------------------------------------------------------
// Delete / ripple delete
// ---------------------------------------------------------------------------

export interface DeleteClipsInput {
  clipIds: readonly string[];
  /** Close the gap: later clips on the same track shift left by the removed durations. */
  ripple?: boolean;
}

export function deleteClips(doc: ProjectDoc, input: DeleteClipsInput): TimelineResult {
  const locs = locate(doc, input.clipIds);
  if (!locs) return fail('NOT_FOUND');
  if (anyLocked(doc, locs)) return fail('TRACK_LOCKED');
  const ids = new Set(input.clipIds);
  const tracks = doc.tracks.map((track) => {
    const removed = track.clips.filter((c) => ids.has(c.id));
    if (removed.length === 0) return track;
    let clips = track.clips.filter((c) => !ids.has(c.id));
    if (input.ripple) {
      clips = clips.map((c) => {
        let shift = 0;
        for (const r of removed) if (clipEnd(r) <= c.start + EPS) shift += r.duration;
        return shift > 0 ? { ...c, start: roundTime(Math.max(0, c.start - shift)) } : c;
      });
    }
    return { ...track, clips };
  });
  return success(withTracks(doc, tracks), { selection: [] });
}

// ---------------------------------------------------------------------------
// Duplicate
// ---------------------------------------------------------------------------

/** Duplicate clips; the copies keep their relative layout and are placed right after the group. */
export function duplicateClips(doc: ProjectDoc, input: { clipIds: readonly string[]; collision?: CollisionMode }, ctx?: TimelineContext): TimelineResult {
  const locs = locate(doc, input.clipIds);
  if (!locs) return fail('NOT_FOUND');
  if (anyLocked(doc, locs)) return fail('TRACK_LOCKED');
  let groupStart = Infinity;
  let groupEnd = -Infinity;
  for (const { clip } of locs.values()) {
    groupStart = Math.min(groupStart, clip.start);
    groupEnd = Math.max(groupEnd, clipEnd(clip));
  }
  const offset = groupEnd - groupStart;
  const copies = new Map<number, Clip[]>();
  const created: string[] = [];
  for (const id of input.clipIds) {
    const { trackIndex, clip } = locs.get(id)!;
    const copy: Clip = { ...structuredClone(clip), id: newIdFrom(ctx, 'clp'), start: roundTime(clip.start + offset) };
    created.push(copy.id);
    copies.set(trackIndex, [...(copies.get(trackIndex) ?? []), copy]);
  }
  const tracks = [...doc.tracks];
  const createdSet = new Set(created);
  for (const [i, list] of copies) {
    const resolved = resolveTrackClips([...tracks[i]!.clips, ...list], createdSet, input.collision ?? 'push');
    if (!resolved) return fail('OVERLAP');
    if (exceedsClipLimit(resolved)) return fail('CLIP_LIMIT');
    tracks[i] = { ...tracks[i]!, clips: resolved };
  }
  return success(withTracks(doc, tracks), { created, selection: created });
}

// ---------------------------------------------------------------------------
// Speed
// ---------------------------------------------------------------------------

/**
 * Change playback speed of a video/audio clip (0.25×–4×). The source span is kept, so the clip
 * duration becomes `duration × oldSpeed / newSpeed`; later clips are pushed (or the change is
 * rejected) when it grows into them.
 */
export function setClipSpeed(doc: ProjectDoc, input: { clipId: string; speed: number; collision?: CollisionMode }): TimelineResult {
  const loc = findClip(doc, input.clipId);
  if (!loc) return fail('NOT_FOUND');
  if (loc.track.locked) return fail('TRACK_LOCKED');
  const { clip } = loc;
  if (!isTimedMedia(clip)) return fail('UNSUPPORTED');
  if (!Number.isFinite(input.speed) || input.speed < SPEED_MIN - EPS || input.speed > SPEED_MAX + EPS) return fail('OUT_OF_RANGE');
  const speed = Math.round(input.speed * 100) / 100;
  if (Math.abs(speed - clip.speed) < EPS) return fail('NOTHING_TO_DO');
  const duration = roundTime(sourceSpan(clip) / speed);
  if (duration < MIN_CLIP_DURATION - EPS) return fail('TOO_SHORT');
  return replaceClip(doc, loc.trackIndex, fitClipEffects({ ...clip, speed, duration }), input.collision ?? 'push');
}

// ---------------------------------------------------------------------------
// Transitions, audio, properties
// ---------------------------------------------------------------------------

/** Set or clear (`null` / type 'none') the transition on a clip edge. Duration is clamped to fit. */
export function setTransition(doc: ProjectDoc, input: { clipId: string; edge: 'in' | 'out'; transition: Transition | null }): TimelineResult {
  const loc = findClip(doc, input.clipId);
  if (!loc) return fail('NOT_FOUND');
  if (loc.track.locked) return fail('TRACK_LOCKED');
  const { clip } = loc;
  const key = input.edge === 'in' ? 'transitionIn' : 'transitionOut';
  const other = input.edge === 'in' ? clip.transitionOut : clip.transitionIn;
  const next: Clip = { ...clip };
  if (!input.transition || input.transition.type === 'none') {
    if (!clip[key]) return fail('NOTHING_TO_DO');
    delete next[key];
  } else {
    if (!Number.isFinite(input.transition.duration) || input.transition.duration < 0) return fail('OUT_OF_RANGE');
    const max = Math.min(TRANSITION_MAX, clip.duration - (other?.duration ?? 0));
    next[key] = { type: input.transition.type, duration: roundTime(clamp(input.transition.duration, 0, Math.max(0, max))) };
  }
  return replaceClip(doc, loc.trackIndex, next, 'none');
}

export interface AudioPatch {
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
}

/** Volume (video/audio, 0–2) and fades (audio, fadeIn + fadeOut ≤ duration). */
export function setClipAudio(doc: ProjectDoc, input: { clipId: string } & AudioPatch): TimelineResult {
  const loc = findClip(doc, input.clipId);
  if (!loc) return fail('NOT_FOUND');
  if (loc.track.locked) return fail('TRACK_LOCKED');
  const { clip } = loc;
  if (!isTimedMedia(clip)) return fail('UNSUPPORTED');
  if ((input.fadeIn !== undefined || input.fadeOut !== undefined) && clip.kind !== 'audio') return fail('UNSUPPORTED');
  for (const v of [input.volume, input.fadeIn, input.fadeOut]) if (v !== undefined && (!Number.isFinite(v) || v < 0)) return fail('OUT_OF_RANGE');
  let next: Clip = { ...clip };
  if (input.volume !== undefined) next.volume = Math.round(clamp(input.volume, 0, VOLUME_MAX) * 100) / 100;
  if (next.kind === 'audio') {
    if (input.fadeIn !== undefined) {
      next.fadeIn = roundTime(clamp(input.fadeIn, 0, next.duration));
      if (input.fadeOut === undefined) next.fadeOut = roundTime(clamp(next.fadeOut, 0, next.duration - next.fadeIn));
    }
    if (input.fadeOut !== undefined) next.fadeOut = roundTime(clamp(input.fadeOut, 0, Math.max(0, next.duration - next.fadeIn)));
    next = fitClipEffects(next);
  }
  return replaceClip(doc, loc.trackIndex, next, 'none');
}

/** Non-timing properties edited from the inspector; fields that do not apply to the clip kind are rejected. */
export interface ClipPropsPatch {
  transform?: Partial<Transform>;
  fit?: FitMode;
  kenBurns?: boolean;
  text?: string;
  style?: Partial<TextStyle>;
  animation?: string;
  params?: Record<string, MotionParamValue>;
}

export function updateClipProps(doc: ProjectDoc, clipId: string, patch: ClipPropsPatch): TimelineResult {
  const loc = findClip(doc, clipId);
  if (!loc) return fail('NOT_FOUND');
  if (loc.track.locked) return fail('TRACK_LOCKED');
  const clip = loc.clip;
  const next = { ...clip } as Clip;
  if (patch.transform) {
    if (next.kind !== 'video' && next.kind !== 'image' && next.kind !== 'text') return fail('UNSUPPORTED');
    const t = { ...next.transform, ...patch.transform };
    if (![t.x, t.y, t.scale, t.rotation, t.opacity].every(Number.isFinite)) return fail('OUT_OF_RANGE');
    t.scale = Math.max(0, t.scale);
    t.opacity = clamp(t.opacity, 0, 1);
    next.transform = t;
  }
  if (patch.fit !== undefined) {
    if (next.kind !== 'video' && next.kind !== 'image') return fail('UNSUPPORTED');
    next.fit = patch.fit;
  }
  if (patch.kenBurns !== undefined) {
    if (next.kind !== 'image') return fail('UNSUPPORTED');
    next.kenBurns = patch.kenBurns;
  }
  if (patch.text !== undefined || patch.style || patch.animation !== undefined) {
    if (next.kind !== 'text') return fail('UNSUPPORTED');
    if (patch.text !== undefined) {
      if (patch.text.length > PROJECT_LIMITS.maxTextLength) return fail('OUT_OF_RANGE');
      next.text = patch.text;
    }
    if (patch.style) next.style = { ...next.style, ...patch.style };
    if (patch.animation !== undefined) next.animation = patch.animation;
  }
  if (patch.params) {
    if (next.kind !== 'motion') return fail('UNSUPPORTED');
    next.params = { ...next.params, ...patch.params };
  }
  return replaceClip(doc, loc.trackIndex, next, 'none');
}

/**
 * Set start and/or duration from the inspector. Start moves the clip (collision handled);
 * duration trims the end edge (clamped like a trim) for media, or resizes stills freely
 * (pushing later clips).
 */
export function setClipTiming(
  doc: ProjectDoc,
  input: { clipId: string; start?: number; duration?: number; collision?: CollisionMode },
  ctx?: TimelineContext,
): TimelineResult {
  let current = doc;
  let changed = false;
  const loc = findClip(doc, input.clipId);
  if (!loc) return fail('NOT_FOUND');
  if (loc.track.locked) return fail('TRACK_LOCKED');
  if (input.start !== undefined) {
    if (!Number.isFinite(input.start) || input.start < 0) return fail('OUT_OF_RANGE');
    const r = moveClips(current, { clipIds: [input.clipId], deltaTime: input.start - loc.clip.start, collision: input.collision ?? 'reject' });
    if (r.ok) {
      current = r.doc;
      changed = true;
    } else if (r.error.code !== 'NOTHING_TO_DO') return r;
  }
  if (input.duration !== undefined) {
    if (!Number.isFinite(input.duration) || input.duration < MIN_CLIP_DURATION - EPS) return fail('TOO_SHORT');
    const now = findClip(current, input.clipId)!;
    if (isTimedMedia(now.clip)) {
      const r = trimClip(current, { clipId: input.clipId, edge: 'end', time: now.clip.start + input.duration }, ctx);
      if (r.ok) {
        current = r.doc;
        changed = true;
      } else if (r.error.code !== 'NOTHING_TO_DO') return r;
    } else if (Math.abs(now.clip.duration - input.duration) > EPS) {
      const r = replaceClip(current, now.trackIndex, fitClipEffects({ ...now.clip, duration: roundTime(input.duration) }), input.collision ?? 'push');
      if (!r.ok) return r;
      current = r.doc;
      changed = true;
    }
  }
  return changed ? success(current, { selection: [input.clipId] }) : fail('NOTHING_TO_DO');
}
