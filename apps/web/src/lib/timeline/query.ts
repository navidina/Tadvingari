import { computeContentDuration, type Clip, type ClipKind, type ProjectDoc, type Track } from '@tadvingari/shared';
import { roundTime } from './time';

export interface ClipLocation {
  track: Track;
  trackIndex: number;
  clip: Clip;
  clipIndex: number;
}

export function clipEnd(clip: Pick<Clip, 'start' | 'duration'>): number {
  return clip.start + clip.duration;
}

export function findTrack(doc: ProjectDoc, trackId: string): { track: Track; index: number } | null {
  const index = doc.tracks.findIndex((t) => t.id === trackId);
  return index === -1 ? null : { track: doc.tracks[index]!, index };
}

export function findClip(doc: ProjectDoc, clipId: string): ClipLocation | null {
  for (let trackIndex = 0; trackIndex < doc.tracks.length; trackIndex++) {
    const track = doc.tracks[trackIndex]!;
    const clipIndex = track.clips.findIndex((c) => c.id === clipId);
    if (clipIndex !== -1) return { track, trackIndex, clip: track.clips[clipIndex]!, clipIndex };
  }
  return null;
}

/** All clips with their tracks, in track order then clip order. */
export function allClips(doc: ProjectDoc): ClipLocation[] {
  const out: ClipLocation[] = [];
  doc.tracks.forEach((track, trackIndex) =>
    track.clips.forEach((clip, clipIndex) => out.push({ track, trackIndex, clip, clipIndex })),
  );
  return out;
}

/** Clips that have a media source with an in-point and speed (video/audio). */
export function isTimedMedia(clip: Clip): clip is Extract<Clip, { kind: 'video' | 'audio' }> {
  return clip.kind === 'video' || clip.kind === 'audio';
}

export function hasTransform(clip: Clip): clip is Extract<Clip, { kind: 'video' | 'image' | 'text' }> {
  return clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'text';
}

export function hasVolume(clip: Clip): clip is Extract<Clip, { kind: 'video' | 'audio' }> {
  return isTimedMedia(clip);
}

/** Seconds of source media consumed by a clip (duration × speed). */
export function sourceSpan(clip: Clip): number {
  return isTimedMedia(clip) ? clip.duration * clip.speed : clip.duration;
}

/** Track kinds a clip of `kind` may be placed on. */
export function trackKindsForClip(kind: ClipKind): Track['kind'][] {
  return kind === 'image' ? ['image', 'video'] : [kind];
}

/** Clips on a track sorted by start (a copy). */
export function sortedClips(track: Track): Clip[] {
  return [...track.clips].sort((a, b) => a.start - b.start);
}

/** Total length the document should report: last clip end or last caption end. */
export function contentDuration(doc: ProjectDoc): number {
  let end = computeContentDuration(doc);
  for (const seg of doc.captions?.segments ?? []) end = Math.max(end, seg.end);
  return roundTime(end);
}

/** Clips of a track that intersect the half-open time range [from, to). */
export function clipsInRange(track: Track, from: number, to: number): Clip[] {
  return track.clips.filter((c) => c.start < to && clipEnd(c) > from);
}

/** Clips under the time `t` (strictly inside, not at an edge), across all tracks. */
export function clipsAtTime(doc: ProjectDoc, t: number): ClipLocation[] {
  return allClips(doc).filter(({ clip }) => clip.start < t && clipEnd(clip) > t);
}
