import type {
  AudioClip,
  CaptionSegment,
  Clip,
  CutRange,
  ProjectDoc,
  Track,
  VideoClip,
  Word,
} from '@tadvingari/shared';

/*
 * Silence-cut semantics.
 *
 * `doc.cuts` are ranges of the *uncut project timeline* (seconds) that are removed from the
 * output. Everything after a removed range shifts left by its length. Concretely:
 * - video and audio clips are split into sub-clips around every removed range; each sub-clip
 *   keeps playing its source from the right offset (`mediaStart` advances by the skipped time ×
 *   speed), so the removed media is skipped; audio clips marked `ignoreCuts` (voice-over,
 *   narration recorded for the edited video) only have their start remapped and play whole;
 * - text, image and motion clips are not split (that would replay their entrance animation):
 *   their start and end are remapped, so they shrink by the removed time they overlapped and
 *   disappear when fully inside a removed range;
 * - caption words/segments are remapped the same way; words fully inside a cut are dropped;
 * - `doc.duration` is remapped.
 * The result is a cut-free document that compiles exactly like any other.
 */

/** Durations shorter than this (seconds) are treated as empty. Half a frame at 30 fps. */
export const MIN_CLIP_SEC = 1 / 60;

const EPS = 1e-6;

function roundTime(t: number): number {
  return Math.round(t * 1e6) / 1e6;
}

/** Sort, clamp to >= 0, drop empty ranges and merge overlapping/touching ranges. */
export function normalizeCuts(cuts: readonly CutRange[] | undefined | null): CutRange[] {
  if (!cuts?.length) return [];
  const sorted = cuts
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end))
    .map((c) => ({ start: Math.max(0, c.start), end: Math.max(0, c.end) }))
    .filter((c) => c.end - c.start > EPS)
    .sort((a, b) => a.start - b.start);
  const out: CutRange[] = [];
  for (const c of sorted) {
    const last = out[out.length - 1];
    if (last && c.start <= last.end + EPS) last.end = Math.max(last.end, c.end);
    else out.push({ ...c });
  }
  return out;
}

/** Total removed time in `cuts` (normalized) before time `t`. */
function removedBefore(t: number, cuts: readonly CutRange[]): number {
  let removed = 0;
  for (const c of cuts) {
    if (c.start >= t) break;
    removed += Math.min(c.end, t) - c.start;
  }
  return removed;
}

/**
 * Map a time of the uncut timeline to the cut timeline. A time inside a removed range maps to
 * the point where the range was removed. `cuts` need not be normalized.
 */
export function remapTime(t: number, cuts: readonly CutRange[] | undefined | null): number {
  const norm = normalizeCuts(cuts);
  return roundTime(Math.max(0, t - removedBefore(t, norm)));
}

/**
 * Complement of `cuts` within [from, to): the ranges of the uncut timeline that are kept.
 */
export function keepRanges(from: number, to: number, cuts: readonly CutRange[] | undefined | null): CutRange[] {
  const norm = normalizeCuts(cuts);
  const out: CutRange[] = [];
  let cursor = from;
  for (const c of norm) {
    if (c.end <= cursor) continue;
    if (c.start >= to) break;
    if (c.start > cursor) out.push({ start: cursor, end: Math.min(c.start, to) });
    cursor = Math.max(cursor, c.end);
    if (cursor >= to) break;
  }
  if (cursor < to) out.push({ start: cursor, end: to });
  return out.filter((r) => r.end - r.start > EPS);
}

function splitMediaClip<C extends VideoClip | AudioClip>(clip: C, cuts: readonly CutRange[]): C[] {
  const end = clip.start + clip.duration;
  const keeps = keepRanges(clip.start, end, cuts).filter((k) => k.end - k.start >= MIN_CLIP_SEC);
  if (keeps.length === 1 && Math.abs(keeps[0]!.start - clip.start) < EPS && Math.abs(keeps[0]!.end - end) < EPS) {
    return [{ ...clip, start: remapTime(clip.start, cuts) }];
  }
  return keeps.map((k, i) => {
    const part: C = {
      ...clip,
      id: keeps.length === 1 ? clip.id : `${clip.id}~${i + 1}`,
      start: remapTime(k.start, cuts),
      duration: roundTime(k.end - k.start),
      mediaStart: roundTime(clip.mediaStart + (k.start - clip.start) * clip.speed),
    };
    // Only the outer edges keep their transitions; internal cut points are hard cuts.
    if (i > 0 || Math.abs(k.start - clip.start) > EPS) delete part.transitionIn;
    if (i < keeps.length - 1 || Math.abs(k.end - end) > EPS) delete part.transitionOut;
    if (clip.kind === 'audio') {
      const audio = part as AudioClip;
      if (i > 0) audio.fadeIn = 0;
      if (i < keeps.length - 1) audio.fadeOut = 0;
    }
    return part;
  });
}

function remapClip(clip: Clip, cuts: readonly CutRange[]): Clip[] {
  // Independent audio (voice-over) keeps playing in one piece from its remapped start.
  if (clip.kind === 'audio' && clip.ignoreCuts) return [{ ...clip, start: remapTime(clip.start, cuts) }];
  if (clip.kind === 'video' || clip.kind === 'audio') return splitMediaClip(clip, cuts);
  const start = remapTime(clip.start, cuts);
  const end = remapTime(clip.start + clip.duration, cuts);
  if (end - start < MIN_CLIP_SEC) return [];
  return [{ ...clip, start, duration: roundTime(end - start) }];
}

function remapWord(word: Word, cuts: readonly CutRange[]): Word | null {
  const start = remapTime(word.start, cuts);
  const end = remapTime(word.end, cuts);
  // A word whose whole span was removed is gone; zero-length words that were not cut survive.
  if (word.end > word.start && end - start < EPS) return null;
  return { ...word, start, end };
}

/** Remap caption segments (and their words) through `cuts`; empty segments are dropped. */
export function remapCaptionSegments(segments: readonly CaptionSegment[], cuts: readonly CutRange[] | undefined | null): CaptionSegment[] {
  const norm = normalizeCuts(cuts);
  if (!norm.length) return segments.map((s) => ({ ...s, words: s.words.map((w) => ({ ...w })) }));
  const out: CaptionSegment[] = [];
  for (const seg of segments) {
    const words = seg.words.map((w) => remapWord(w, norm)).filter((w): w is Word => w !== null);
    const start = remapTime(seg.start, norm);
    const end = remapTime(seg.end, norm);
    if (seg.words.length > 0 && words.length === 0) continue;
    if (seg.words.length === 0 && end - start < EPS) continue;
    out.push({ ...seg, start, end, words });
  }
  return out;
}

/**
 * Apply `doc.cuts` to the whole document (pure). Returns a new document without `cuts`; when
 * there are no cuts it returns a structurally equal copy.
 */
export function applyCutsToDoc(doc: ProjectDoc): ProjectDoc {
  const cuts = normalizeCuts(doc.cuts);
  const { cuts: _omit, ...rest } = structuredClone(doc);
  void _omit;
  if (!cuts.length) return rest;
  const tracks: Track[] = rest.tracks.map((track) => ({
    ...track,
    clips: track.clips.flatMap((clip) => remapClip(clip, cuts)),
  }));
  const out: ProjectDoc = { ...rest, duration: remapTime(rest.duration, cuts), tracks };
  if (rest.captions) out.captions = { ...rest.captions, segments: remapCaptionSegments(rest.captions.segments, cuts) };
  return out;
}

/** Total time removed by `cuts` within [0, duration]. */
export function totalCutDuration(cuts: readonly CutRange[] | undefined | null, duration = Number.POSITIVE_INFINITY): number {
  return roundTime(removedBefore(duration, normalizeCuts(cuts)));
}
