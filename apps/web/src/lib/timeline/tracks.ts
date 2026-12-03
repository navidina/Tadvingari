import { PROJECT_LIMITS, type ProjectDoc, type Track, type TrackKind } from '@tadvingari/shared';
import { newIdFrom, type TimelineContext } from './context';
import { fail, success, type TimelineResult } from './errors';
import { findTrack } from './query';
import { withTracks } from './placement';

export interface AddTrackInput {
  kind: TrackKind;
  /** Position in `doc.tracks` (z-order, last = front). Default: the end (front of the stack). */
  index?: number;
}

/** Add an empty track. `created[0]` is the new track id. */
export function addTrack(doc: ProjectDoc, input: AddTrackInput, ctx?: TimelineContext): TimelineResult {
  if (doc.tracks.length >= PROJECT_LIMITS.maxTracks) return fail('TRACK_LIMIT');
  const track: Track = { id: newIdFrom(ctx, 'trk'), kind: input.kind, clips: [] };
  const index = input.index === undefined ? doc.tracks.length : Math.max(0, Math.min(doc.tracks.length, Math.round(input.index)));
  const tracks = [...doc.tracks];
  tracks.splice(index, 0, track);
  return success(withTracks(doc, tracks), { created: [track.id] });
}

/** Remove a track and all its clips. Locked tracks cannot be removed. */
export function removeTrack(doc: ProjectDoc, trackId: string): TimelineResult {
  const found = findTrack(doc, trackId);
  if (!found) return fail('NOT_FOUND');
  if (found.track.locked) return fail('TRACK_LOCKED');
  return success(withTracks(doc, doc.tracks.filter((t) => t.id !== trackId)), { selection: [] });
}

/** Move a track to another z-order position (index in `doc.tracks`). */
export function moveTrack(doc: ProjectDoc, trackId: string, toIndex: number): TimelineResult {
  const found = findTrack(doc, trackId);
  if (!found) return fail('NOT_FOUND');
  const target = Math.max(0, Math.min(doc.tracks.length - 1, Math.round(toIndex)));
  if (target === found.index) return fail('NOTHING_TO_DO');
  const tracks = doc.tracks.filter((t) => t.id !== trackId);
  tracks.splice(target, 0, found.track);
  return success({ ...doc, tracks });
}

export type TrackFlag = 'muted' | 'hidden' | 'locked';

/** Set (or toggle when `value` is omitted) a track flag. Flags are dropped from JSON when false. */
export function setTrackFlag(doc: ProjectDoc, trackId: string, flag: TrackFlag, value?: boolean): TimelineResult {
  const found = findTrack(doc, trackId);
  if (!found) return fail('NOT_FOUND');
  const nextValue = value ?? !found.track[flag];
  if (Boolean(found.track[flag]) === nextValue) return fail('NOTHING_TO_DO');
  const track: Track = { ...found.track };
  if (nextValue) track[flag] = true;
  else delete track[flag];
  const tracks = [...doc.tracks];
  tracks[found.index] = track;
  return success({ ...doc, tracks });
}
