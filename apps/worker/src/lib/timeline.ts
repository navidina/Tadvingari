import type { AudioClip, CaptionSegment, CaptionsConfig, CutRange, ProjectDoc, VideoClip, Word } from '@tadvingari/shared';

/*
 * Mapping between a media file's own time (what STT / silence detection see) and the project
 * timeline (where the file's clips sit). doc.cuts and caption times live on the *uncut* timeline.
 */

const EPS = 1e-6;

function r3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

type MediaClip = VideoClip | AudioClip;

/** Visible video/audio clips that play `assetId`, in timeline order. */
export function clipsForAsset(doc: ProjectDoc, assetId: string): MediaClip[] {
  const out: MediaClip[] = [];
  for (const t of doc.tracks) {
    if (t.hidden) continue;
    for (const c of t.clips) if ((c.kind === 'video' || c.kind === 'audio') && c.assetId === assetId) out.push(c);
  }
  return out.sort((a, b) => a.start - b.start);
}

function mediaWindow(c: MediaClip): { from: number; to: number } {
  return { from: c.mediaStart, to: c.mediaStart + c.duration * c.speed };
}

/** Timeline time of media time `t`, or null when no clip of the asset plays that moment. */
export function mediaToTimeline(clips: readonly MediaClip[], t: number): number | null {
  for (const c of clips) {
    const w = mediaWindow(c);
    if (t >= w.from - EPS && t <= w.to + EPS) return r3(c.start + (Math.min(Math.max(t, w.from), w.to) - c.mediaStart) / c.speed);
  }
  return null;
}

/** Media range → timeline ranges (one per clip window it overlaps). */
export function mapRangeToTimeline(clips: readonly MediaClip[], range: CutRange): CutRange[] {
  const out: CutRange[] = [];
  for (const c of clips) {
    const w = mediaWindow(c);
    const from = Math.max(range.start, w.from);
    const to = Math.min(range.end, w.to);
    if (to - from <= EPS) continue;
    out.push({ start: r3(c.start + (from - c.mediaStart) / c.speed), end: r3(c.start + (to - c.mediaStart) / c.speed) });
  }
  return out;
}

/** Timeline ranges (e.g. doc.cuts) → the media-time ranges of the asset they remove, merged. */
export function mapTimelineRangesToMedia(clips: readonly MediaClip[], ranges: readonly CutRange[]): CutRange[] {
  const out: CutRange[] = [];
  for (const r of ranges) {
    for (const c of clips) {
      const from = Math.max(r.start, c.start);
      const to = Math.min(r.end, c.start + c.duration);
      if (to - from <= EPS) continue;
      out.push({ start: r3(c.mediaStart + (from - c.start) * c.speed), end: r3(c.mediaStart + (to - c.start) * c.speed) });
    }
  }
  return mergeRanges(out);
}

/**
 * Where a dubbed line can play, in media time: from the segment start (or, when that moment was
 * cut away, from the end of the cut) until the next segment or the next cut, whichever comes
 * first, so a line fitted to its slot is never chopped by a silence cut.
 */
export function dubSlot(segStart: number, nextStart: number, mediaCuts: readonly CutRange[]): { start: number; slot: number } {
  let start = segStart;
  for (const c of mediaCuts) if (start >= c.start - EPS && start < c.end - EPS) start = c.end;
  let end = nextStart;
  for (const c of mediaCuts) {
    if (c.start > start + EPS) {
      end = Math.min(end, c.start);
      break;
    }
  }
  return { start: r3(start), slot: r3(Math.max(0.3, end - start)) };
}

/**
 * Re-time media-time caption segments onto the timeline of the asset's clips. Words outside every
 * clip are dropped (empty segments too). Without clips the segments are returned unchanged.
 */
export function mapSegmentsToTimeline(doc: ProjectDoc, assetId: string, segments: readonly CaptionSegment[]): CaptionSegment[] {
  const clips = clipsForAsset(doc, assetId);
  if (!clips.length) return segments.map((s) => ({ ...s, words: s.words.map((w) => ({ ...w })) }));
  const out: CaptionSegment[] = [];
  for (const s of segments) {
    const words: Word[] = [];
    for (const w of s.words) {
      const start = mediaToTimeline(clips, w.start);
      const end = mediaToTimeline(clips, w.end);
      if (start === null || end === null || end < start) continue;
      words.push({ ...w, start, end });
    }
    if (!words.length) continue;
    out.push({ id: s.id, start: words[0]!.start, end: Math.max(words.at(-1)!.end, words[0]!.start), words });
  }
  return out;
}

/** Segments inside [from, to) of media time, shifted so `from` becomes 0 (clips of long videos). */
export function windowSegments(segments: readonly CaptionSegment[], from: number, to: number): CaptionSegment[] {
  const out: CaptionSegment[] = [];
  let n = 0;
  for (const s of segments) {
    if (s.end <= from || s.start >= to) continue;
    const words = s.words
      .filter((w) => w.start >= from - EPS && w.end <= to + EPS)
      .map((w) => ({ ...w, start: r3(Math.max(0, w.start - from)), end: r3(Math.max(0, Math.min(to, w.end) - from)) }));
    if (!words.length) continue;
    n += 1;
    out.push({ id: `seg-${n}`, start: words[0]!.start, end: words.at(-1)!.end, words });
  }
  return out;
}

/** Sort, clamp and merge ranges (touching ranges merge). */
export function mergeRanges(ranges: readonly CutRange[], min = 0, max = Number.POSITIVE_INFINITY): CutRange[] {
  const sorted = ranges
    .map((r) => ({ start: Math.max(min, r.start), end: Math.min(max, r.end) }))
    .filter((r) => r.end - r.start > EPS)
    .sort((a, b) => a.start - b.start);
  const out: CutRange[] = [];
  for (const r of sorted) {
    const last = out.at(-1);
    if (last && r.start <= last.end + EPS) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out.map((r) => ({ start: r3(r.start), end: r3(r.end) }));
}

export const DEFAULT_CAPTION_STYLE = 'caption.karaoke';

/** Captions config for new segments, keeping the user's existing style choices. */
export function withCaptions(existing: CaptionsConfig | undefined, segments: CaptionSegment[], styleId?: string | null): CaptionsConfig {
  return {
    styleId: styleId ?? existing?.styleId ?? DEFAULT_CAPTION_STYLE,
    segments,
    position: existing?.position ?? 'bottom',
    fontScale: existing?.fontScale ?? 1,
    ...(existing?.highlightColor ? { highlightColor: existing.highlightColor } : {}),
    enabled: true,
  };
}

/** Max characters per caption line for an aspect (vertical frames are narrow). */
export function captionLineChars(aspect: ProjectDoc['aspect']): number {
  return aspect === '16:9' ? 42 : aspect === '1:1' ? 30 : 24;
}
