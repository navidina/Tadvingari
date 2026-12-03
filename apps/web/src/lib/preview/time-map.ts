import { normalizeCuts, remapTime } from '@tadvingari/composer';
import type { CaptionSegment, CutRange } from '@tadvingari/shared';

/*
 * The document is edited on the *uncut* (source) timeline: caption words, clips and `doc.cuts`
 * all use it. The preview/export plays the *cut* timeline (silence ranges removed). These helpers
 * convert between the two so a click on a word seeks the player to the right frame and the
 * player clock highlights the right word.
 */

/** Uncut (document) time → preview time. Times inside a removed range map to where it was cut. */
export function docToPreviewTime(t: number, cuts: readonly CutRange[] | undefined | null): number {
  return remapTime(t, cuts);
}

/** Preview time → uncut (document) time. Lands right after any cut at the same point. */
export function previewToDocTime(t: number, cuts: readonly CutRange[] | undefined | null): number {
  const norm = normalizeCuts(cuts);
  let shift = 0;
  for (const c of norm) {
    // Kept time before this cut on the preview timeline.
    if (c.start - shift > t + 1e-9) break;
    shift += c.end - c.start;
  }
  return Math.round((t + shift) * 1000) / 1000;
}

/** True when the uncut time `t` lies inside a removed range. */
export function isCutAt(t: number, cuts: readonly CutRange[] | undefined | null): boolean {
  return normalizeCuts(cuts).some((c) => t >= c.start && t < c.end);
}

export interface CaptionCursor {
  segmentIndex: number;
  wordIndex: number;
}

/**
 * Segment/word under the uncut time `t` (the active word for highlighting). Between words of a
 * segment the previous word stays active; outside every segment returns null.
 */
export function captionAt(segments: readonly CaptionSegment[], t: number): CaptionCursor | null {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = segments[mid]!;
    if (t < s.start) hi = mid - 1;
    else if (t >= s.end) lo = mid + 1;
    else {
      let wordIndex = -1;
      for (let i = 0; i < s.words.length; i++) {
        if (s.words[i]!.start <= t) wordIndex = i;
        else break;
      }
      return { segmentIndex: mid, wordIndex };
    }
  }
  return null;
}
