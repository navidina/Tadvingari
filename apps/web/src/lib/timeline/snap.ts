import type { ProjectDoc } from '@tadvingari/shared';
import { EPS } from './constants';
import { clipEnd } from './query';
import { roundTime } from './time';

export type SnapKind = 'origin' | 'playhead' | 'clip-start' | 'clip-end' | 'caption';

export interface SnapPoint {
  time: number;
  kind: SnapKind;
}

export interface SnapPointOptions {
  playhead?: number;
  /** Clips being dragged/trimmed (their own edges must not attract them). */
  excludeClipIds?: ReadonlySet<string> | readonly string[];
  /** Include caption segment boundaries (default true). */
  captions?: boolean;
  /** Ignore clips on hidden tracks (default false). */
  skipHiddenTracks?: boolean;
}

/** Sorted, de-duplicated snap targets: 0, playhead, clip edges, caption boundaries. */
export function collectSnapPoints(doc: ProjectDoc, options: SnapPointOptions = {}): SnapPoint[] {
  const exclude = options.excludeClipIds instanceof Set ? options.excludeClipIds : new Set(options.excludeClipIds ?? []);
  const points: SnapPoint[] = [{ time: 0, kind: 'origin' }];
  if (options.playhead !== undefined && options.playhead >= 0) points.push({ time: options.playhead, kind: 'playhead' });
  for (const track of doc.tracks) {
    if (options.skipHiddenTracks && track.hidden) continue;
    for (const clip of track.clips) {
      if (exclude.has(clip.id)) continue;
      points.push({ time: clip.start, kind: 'clip-start' }, { time: clipEnd(clip), kind: 'clip-end' });
    }
  }
  if (options.captions !== false) {
    for (const seg of doc.captions?.segments ?? []) points.push({ time: seg.start, kind: 'caption' }, { time: seg.end, kind: 'caption' });
  }
  // Priority on equal time: playhead > clip edges > caption > origin (sort keeps first).
  const rank: Record<SnapKind, number> = { playhead: 0, 'clip-start': 1, 'clip-end': 1, caption: 2, origin: 3 };
  points.sort((a, b) => a.time - b.time || rank[a.kind] - rank[b.kind]);
  const out: SnapPoint[] = [];
  for (const p of points) if (!out.length || Math.abs(out[out.length - 1]!.time - p.time) > EPS) out.push(p);
  return out;
}

/** Index of the point nearest to `t` (binary search over sorted points), -1 if none. */
function nearestIndex(points: readonly SnapPoint[], t: number): number {
  if (points.length === 0) return -1;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]!.time < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(points[lo - 1]!.time - t) <= Math.abs(points[lo]!.time - t)) return lo - 1;
  return lo;
}

export interface SnapResult {
  time: number;
  point: SnapPoint | null;
}

/** Snap a single time to the nearest point within `threshold` seconds. */
export function snapTime(t: number, points: readonly SnapPoint[], threshold: number): SnapResult {
  const i = nearestIndex(points, t);
  if (i === -1) return { time: t, point: null };
  const p = points[i]!;
  return Math.abs(p.time - t) <= threshold ? { time: p.time, point: p } : { time: t, point: null };
}

export interface RangeSnapResult {
  start: number;
  point: SnapPoint | null;
  edge: 'start' | 'end' | null;
}

/** Snap a moving range by whichever edge (start or end) is closer to a snap point. */
export function snapRange(start: number, duration: number, points: readonly SnapPoint[], threshold: number): RangeSnapResult {
  const a = snapTime(start, points, threshold);
  const b = snapTime(start + duration, points, threshold);
  const da = a.point ? Math.abs(a.time - start) : Infinity;
  const db = b.point ? Math.abs(b.time - (start + duration)) : Infinity;
  if (da === Infinity && db === Infinity) return { start, point: null, edge: null };
  if (da <= db) return { start: a.time, point: a.point, edge: 'start' };
  return { start: roundTime(b.time - duration), point: b.point, edge: 'end' };
}
