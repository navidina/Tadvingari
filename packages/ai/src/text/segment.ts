import type { CaptionSegment, Word } from '@tadvingari/shared';
import { round } from '../util';

export interface SegmentOptions {
  /** Max characters per caption line (Persian reels: ~22 for 9:16). Default 24. */
  maxCharsPerLine?: number;
  /** Max lines per caption. Default 2. */
  maxLines?: number;
  /** Max on-screen duration of one caption. Default 4 s. */
  maxDurationSec?: number;
  /** A silence of at least this long starts a new caption. Default 0.6 s. */
  pauseSec?: number;
  /** Break after sentence punctuation (`. ؟ ! …`), and after `، ؛ :` when the caption is half full. Default true. */
  breakOnPunctuation?: boolean;
  /** Segment id prefix (ids are `<prefix>-<n>` starting at 1). Default 'seg'. */
  idPrefix?: string;
  /** Captions shorter than this are extended into the following gap (readability). Default 0.7 s. */
  minDurationSec?: number;
}

const STRONG_END_RE = /[.!؟?…]["»)]*$/u;
const WEAK_END_RE = /[،,؛;:]["»)]*$/u;

/** Greedy line wrap by character count (words are never split). */
export function wrapLines(words: readonly string[], maxCharsPerLine: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (!line) line = w;
    else if (line.length + 1 + w.length <= maxCharsPerLine) line += ` ${w}`;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Group timed words into caption segments: a new caption starts on a long pause, when the text
 * would exceed `maxLines × maxCharsPerLine` (by greedy wrapping), when the caption would last
 * longer than `maxDurationSec`, or after sentence punctuation. Word timings are preserved.
 */
export function groupWordsIntoSegments(words: readonly Word[], opts: SegmentOptions = {}): CaptionSegment[] {
  const maxChars = opts.maxCharsPerLine ?? 24;
  const maxLines = opts.maxLines ?? 2;
  const maxDur = opts.maxDurationSec ?? 4;
  const pause = opts.pauseSec ?? 0.6;
  const punct = opts.breakOnPunctuation ?? true;
  const prefix = opts.idPrefix ?? 'seg';
  const minDur = opts.minDurationSec ?? 0.7;

  const clean = words.filter((w) => w.text.trim() !== '').map((w) => ({ ...w, text: w.text.trim() }));
  const groups: Word[][] = [];
  let cur: Word[] = [];

  const flush = () => {
    if (cur.length) groups.push(cur);
    cur = [];
  };

  for (const w of clean) {
    if (cur.length) {
      const last = cur[cur.length - 1]!;
      const first = cur[0]!;
      const gap = w.start - last.end;
      const lines = wrapLines([...cur.map((x) => x.text), w.text], maxChars);
      const tooLong = lines.length > maxLines;
      const tooSlow = w.end - first.start > maxDur;
      if (gap >= pause || tooLong || tooSlow) flush();
    }
    cur.push(w);
    if (punct) {
      const chars = cur.reduce((n, x) => n + x.text.length + 1, -1);
      if (STRONG_END_RE.test(w.text)) flush();
      else if (WEAK_END_RE.test(w.text) && chars >= (maxChars * maxLines) / 2) flush();
    }
  }
  flush();

  const segments: CaptionSegment[] = groups.map((g, i) => ({
    id: `${prefix}-${i + 1}`,
    start: round(g[0]!.start),
    end: round(Math.max(g[g.length - 1]!.end, g[0]!.start)),
    words: g.map((w) => ({ ...w, start: round(w.start), end: round(w.end) })),
  }));

  // extend very short captions into the following silence so they stay readable
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]!;
    if (s.end - s.start >= minDur) continue;
    const nextStart = segments[i + 1]?.start ?? Number.POSITIVE_INFINITY;
    s.end = round(Math.min(s.start + minDur, Math.max(s.end, nextStart)));
  }
  return segments;
}

/** Flatten segments back to words (e.g. before re-grouping with different options). */
export function segmentsToWords(segments: readonly CaptionSegment[]): Word[] {
  return segments.flatMap((s) => s.words.map((w) => ({ ...w })));
}

/** Plain text of a segment. */
export function segmentText(segment: Pick<CaptionSegment, 'words'>): string {
  return segment.words
    .map((w) => w.text)
    .join(' ')
    .trim();
}

/**
 * Spread `text`'s words across [start, end] proportionally to their length — used when a
 * segment's text is replaced (translation, TTS without word timings).
 */
export function distributeWords(text: string, start: number, end: number): Word[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const span = Math.max(0, end - start);
  const weights = tokens.map((t) => Math.max(1, [...t].length) + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  const words: Word[] = [];
  let cursor = start;
  tokens.forEach((t, i) => {
    const d = (span * weights[i]!) / total;
    const wEnd = i === tokens.length - 1 ? end : cursor + d;
    words.push({ text: t, start: round(cursor), end: round(Math.max(cursor, wEnd)) });
    cursor = wEnd;
  });
  return words;
}
