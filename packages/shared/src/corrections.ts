import { normalizePersian } from './persian';
import type { CaptionSegment, ProjectDoc } from './project';

/*
 * Caption corrections for improving Persian speech-to-text (roadmap risk «کیفیت پایین زیرنویس
 * فارسی»: «نمونه‌های اصلاح‌شده برای بهبود مدل با رضایت کاربر»).
 *
 * A transcript is stored in the media file's own time; the user edits the captions on the project
 * timeline. `extractCaptionCorrections` maps every transcript segment onto the timeline through the
 * asset's clips, reads the caption words the user now has in that window and returns the segments
 * whose text changed, in media time, so each pair (audio slice, corrected text) can be used as a
 * fine-tuning sample. Segments that are only partly on the timeline (trimmed) or have no caption
 * words left (deleted) are skipped: an absent caption is not evidence of what was said.
 */

export interface CaptionCorrection {
  /** Transcript segment id. */
  segmentId: string;
  /** Media time of the segment in the source file (seconds). */
  start: number;
  end: number;
  /** What the speech-to-text engine produced (normalized). */
  original: string;
  /** What the user's captions say for the same audio (normalized). */
  corrected: string;
  /** Word-level edit distance between the two. */
  editedWords: number;
}

export interface CaptionCorrectionReport {
  corrections: CaptionCorrection[];
  /** Transcript segments that were fully on the timeline and had captions to compare. */
  comparedSegments: number;
  /** Words of the compared segments (original side). */
  comparedWords: number;
  /** Sum of `editedWords` (substitutions + insertions + deletions). */
  editedWords: number;
}

/** Most corrections stored per transcript (keeps the jsonb small; the rest are dropped). */
export const MAX_CORRECTIONS_PER_TRANSCRIPT = 2000;

const EPS = 1e-6;
/** Slack around a segment's timeline window when collecting caption words (seconds). */
const WINDOW_SLACK = 0.05;

interface MediaClipLike {
  start: number;
  duration: number;
  mediaStart: number;
  speed: number;
}

function clipsOf(doc: ProjectDoc, assetId: string): MediaClipLike[] {
  const out: MediaClipLike[] = [];
  for (const t of doc.tracks) {
    if (t.hidden) continue;
    for (const c of t.clips) if ((c.kind === 'video' || c.kind === 'audio') && c.assetId === assetId) out.push(c);
  }
  return out.sort((a, b) => a.start - b.start);
}

function toTimeline(clips: readonly MediaClipLike[], t: number): number | null {
  for (const c of clips) {
    const speed = c.speed > 0 ? c.speed : 1;
    const from = c.mediaStart;
    const to = c.mediaStart + c.duration * speed;
    if (t >= from - EPS && t <= to + EPS) return c.start + (Math.min(Math.max(t, from), to) - from) / speed;
  }
  return null;
}

/** Text normalized for comparison: Persian letters/ZWNJ, single spaces, no edge punctuation noise. */
export function normalizeCaptionText(text: string): string {
  return normalizePersian(text).replace(/\s+/g, ' ').trim();
}

function tokens(text: string): string[] {
  return text ? text.split(' ') : [];
}

/** Levenshtein distance over word tokens. */
export function wordEditDistance(a: readonly string[], b: readonly string[]): number {
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * Compare a transcript of `assetId` (media-time segments) with the captions of `doc` and return
 * the corrected segments. Pure; returns an empty report when the asset is not on the timeline or
 * the document has no captions.
 */
export function extractCaptionCorrections(doc: ProjectDoc, assetId: string, transcript: readonly CaptionSegment[]): CaptionCorrectionReport {
  const report: CaptionCorrectionReport = { corrections: [], comparedSegments: 0, comparedWords: 0, editedWords: 0 };
  const clips = clipsOf(doc, assetId);
  const captionWords = (doc.captions?.segments ?? [])
    .flatMap((s) => s.words)
    .filter((w) => w.text.trim() !== '')
    .map((w) => ({ text: w.text, mid: (w.start + w.end) / 2 }))
    .sort((x, y) => x.mid - y.mid);
  if (!clips.length || !captionWords.length) return report;

  for (const seg of transcript) {
    if (!seg.words.length) continue;
    let from = Number.POSITIVE_INFINITY;
    let to = Number.NEGATIVE_INFINITY;
    let mapped = true;
    for (const w of seg.words) {
      const a = toTimeline(clips, w.start);
      const b = toTimeline(clips, w.end);
      if (a === null || b === null) {
        mapped = false;
        break;
      }
      from = Math.min(from, a);
      to = Math.max(to, b);
    }
    if (!mapped) continue;
    const inWindow = captionWords.filter((w) => w.mid >= from - WINDOW_SLACK && w.mid <= to + WINDOW_SLACK);
    if (!inWindow.length) continue;
    const original = normalizeCaptionText(seg.words.map((w) => w.text).join(' '));
    const corrected = normalizeCaptionText(inWindow.map((w) => w.text).join(' '));
    const origTokens = tokens(original);
    report.comparedSegments += 1;
    report.comparedWords += origTokens.length;
    if (original === corrected) continue;
    const editedWords = wordEditDistance(origTokens, tokens(corrected));
    report.editedWords += editedWords;
    if (report.corrections.length < MAX_CORRECTIONS_PER_TRANSCRIPT) {
      report.corrections.push({ segmentId: seg.id, start: seg.start, end: seg.end, original, corrected, editedWords });
    }
  }
  return report;
}
