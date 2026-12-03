import { PROJECT_LIMITS, type Clip, type ProjectDoc, type Track } from '@tadvingari/shared';
import { EPS } from './constants';
import { clipEnd, contentDuration } from './query';
import { roundTime } from './time';

/**
 * How an operation treats clips that would overlap on the same track:
 * - `push`: keep the order of clips by start time and shift later clips right until nothing
 *   overlaps (a clip dropped inside another lands right after it).
 * - `reject`: fail with `OVERLAP`.
 */
export type CollisionMode = 'push' | 'reject';

/** True when two clips overlap by more than EPS. */
export function overlaps(a: Pick<Clip, 'start' | 'duration'>, b: Pick<Clip, 'start' | 'duration'>): boolean {
  return a.start < clipEnd(b) - EPS && b.start < clipEnd(a) - EPS;
}

/**
 * Resolve overlaps on one track after `changedIds` were placed/resized.
 * Returns the new clip list sorted by start, or null when `mode === 'reject'` and a changed clip
 * overlaps another clip. Overlaps between two untouched clips are left alone in reject mode.
 */
export function resolveTrackClips(clips: readonly Clip[], changedIds: ReadonlySet<string>, mode: CollisionMode): Clip[] | null {
  // Stable sort: by start; on equal start a changed clip goes first (insert semantics).
  const sorted = clips
    .map((clip, i) => ({ clip, i }))
    .sort((a, b) => {
      const d = a.clip.start - b.clip.start;
      if (Math.abs(d) > EPS) return d;
      const ca = changedIds.has(a.clip.id) ? 0 : 1;
      const cb = changedIds.has(b.clip.id) ? 0 : 1;
      return ca - cb || a.i - b.i;
    })
    .map((x) => x.clip);

  if (mode === 'reject') {
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i]!;
      for (let j = i + 1; j < sorted.length; j++) {
        const b = sorted[j]!;
        if (b.start >= clipEnd(a) - EPS) break;
        if ((changedIds.has(a.id) || changedIds.has(b.id)) && overlaps(a, b)) return null;
      }
    }
    return sorted;
  }

  const out: Clip[] = [];
  let cursor = -Infinity;
  for (const clip of sorted) {
    if (clip.start < cursor - EPS) {
      out.push({ ...clip, start: roundTime(cursor) });
      cursor = roundTime(cursor) + clip.duration;
    } else {
      out.push(clip);
      cursor = Math.max(cursor, clipEnd(clip));
    }
  }
  return out;
}

/** Is [start, start+duration) free on a track (ignoring `ignoreIds`)? */
export function isRangeFree(track: Track, start: number, duration: number, ignoreIds: ReadonlySet<string> = new Set()): boolean {
  return !track.clips.some((c) => !ignoreIds.has(c.id) && overlaps(c, { start, duration }));
}

/** Previous/next neighbours of a clip on its track (by time). */
export function neighbours(track: Track, clip: Clip): { prevEnd: number; nextStart: number } {
  let prevEnd = 0;
  let nextStart = Infinity;
  for (const c of track.clips) {
    if (c.id === clip.id) continue;
    if (clipEnd(c) <= clip.start + EPS) prevEnd = Math.max(prevEnd, clipEnd(c));
    else if (c.start >= clipEnd(clip) - EPS) nextStart = Math.min(nextStart, c.start);
  }
  return { prevEnd, nextStart };
}

/** Rebuild a document with new tracks and an up-to-date duration. */
export function withTracks(doc: ProjectDoc, tracks: Track[]): ProjectDoc {
  const next: ProjectDoc = { ...doc, tracks };
  next.duration = contentDuration(next);
  return next;
}

export function exceedsClipLimit(clips: readonly Clip[]): boolean {
  return clips.length > PROJECT_LIMITS.maxClipsPerTrack;
}
