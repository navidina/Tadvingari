/*
 * Pure caption editing operations on `CaptionSegment[]` (never mutate the input). Word timings
 * are preserved wherever a word survives an edit: retyping a segment aligns the new words with
 * the old ones (longest common subsequence) and only the changed/inserted words get new times,
 * distributed by length inside the time they replace.
 */
import { computeContentDuration, createId, normalizePersian, type CaptionSegment, type CaptionsConfig, type MotionParamValue, type ParamDef, type ProjectDoc, type Word } from '@tadvingari/shared';

/** Shortest duration given to a word that needs new timing (seconds). */
export const MIN_WORD_SEC = 0.08;
/** Smallest timing step of the nudge buttons (seconds). */
export const TIMING_STEP = 0.1;

const round = (t: number): number => Math.round(Math.max(0, t) * 1000) / 1000;

/** Split typed text into caption words (whitespace separated; ZWNJ stays inside words). */
export function tokenize(text: string): string[] {
  return text
    .replace(/[\s ]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

export function segmentText(seg: Pick<CaptionSegment, 'words'>): string {
  return seg.words.map((w) => w.text).join(' ');
}

/** Character fold used for matching (same length as the input): Arabic → Persian letters, lowercase. */
function fold(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch === 'ي' || ch === 'ى' ? 'ی' : ch === 'ك' ? 'ک' : ch;
    out += c.toLowerCase().length === c.length ? c.toLowerCase() : c;
  }
  return out;
}

function sameWord(a: string, b: string): boolean {
  return fold(a) === fold(b);
}

/** Recompute segment bounds from its words (keeps the old bounds for an empty segment). */
export function fitSegment(seg: CaptionSegment): CaptionSegment {
  if (!seg.words.length) return seg;
  const start = Math.min(...seg.words.map((w) => w.start));
  const end = Math.max(...seg.words.map((w) => w.end));
  return { ...seg, start: round(start), end: round(Math.max(start, end)) };
}

/** Indices pairs (oldIndex, newIndex) of a longest common subsequence of words. */
function lcsPairs(a: readonly string[], b: readonly string[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = sameWord(a[i]!, b[j]!) ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (sameWord(a[i]!, b[j]!)) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

/** Spread `texts` over [from, to] proportionally to their length. */
function distribute(texts: readonly string[], from: number, to: number): Word[] {
  const weights = texts.map((t) => Math.max(1, [...t].length));
  const total = weights.reduce((s, w) => s + w, 0);
  const span = Math.max(0, to - from);
  const out: Word[] = [];
  let cursor = from;
  texts.forEach((text, i) => {
    const d = (span * weights[i]!) / total;
    const end = i === texts.length - 1 ? to : cursor + d;
    out.push({ text, start: round(cursor), end: round(Math.max(cursor, end)) });
    cursor = end;
  });
  return out;
}

/**
 * Re-time `newTexts` against `oldWords`: matched words keep their timing (and confidence);
 * runs of new words take the time between the surrounding kept words. If a run has too little
 * room, the neighbouring kept word is released so the run can share its time.
 */
export function retimeWords(oldWords: readonly Word[], newTexts: readonly string[], bounds: { start: number; end: number }): Word[] {
  if (!newTexts.length) return [];
  if (!oldWords.length) return distribute(newTexts, bounds.start, Math.max(bounds.end, bounds.start + MIN_WORD_SEC * newTexts.length));
  if (oldWords.length === newTexts.length) {
    return oldWords.map((w, i) => (w.text === newTexts[i] ? { ...w } : { text: newTexts[i]!, start: w.start, end: w.end }));
  }
  // anchor[j] = index of the old word kept for new word j (or -1).
  const anchor = new Array<number>(newTexts.length).fill(-1);
  for (const [i, j] of lcsPairs(oldWords.map((w) => w.text), newTexts)) anchor[j] = i;

  const result: (Word | null)[] = newTexts.map((text, j) => (anchor[j]! >= 0 ? { ...oldWords[anchor[j]!]!, text } : null));
  let j = 0;
  while (j < newTexts.length) {
    if (result[j]) {
      j++;
      continue;
    }
    let from = j;
    let to = j; // exclusive
    while (to < newTexts.length && !result[to]) to++;
    // Expand over neighbouring anchors until the run has enough room.
    for (;;) {
      const left = from > 0 ? result[from - 1]!.end : bounds.start;
      const right = to < newTexts.length ? result[to]!.start : Math.max(bounds.end, left);
      if (right - left >= MIN_WORD_SEC * (to - from) || (from === 0 && to === newTexts.length)) break;
      if (from > 0) {
        from--;
        result[from] = null;
      } else if (to < newTexts.length) {
        result[to] = null;
        to++;
      } else break;
    }
    const left = from > 0 ? result[from - 1]!.end : bounds.start;
    const right = to < newTexts.length ? result[to]!.start : Math.max(bounds.end, left + MIN_WORD_SEC * (to - from));
    const placed = distribute(newTexts.slice(from, to), left, Math.max(right, left));
    placed.forEach((w, k) => (result[from + k] = w));
    j = to;
  }
  return result as Word[];
}

function indexOfSegment(segments: readonly CaptionSegment[], segmentId: string): number {
  const i = segments.findIndex((s) => s.id === segmentId);
  if (i < 0) throw new Error(`unknown caption segment ${segmentId}`);
  return i;
}

function replaceAt(segments: readonly CaptionSegment[], index: number, ...items: CaptionSegment[]): CaptionSegment[] {
  return [...segments.slice(0, index), ...items, ...segments.slice(index + 1)];
}

/** Retype a whole segment. Empty text removes the segment. */
export function editSegmentText(segments: readonly CaptionSegment[], segmentId: string, text: string): CaptionSegment[] {
  const i = indexOfSegment(segments, segmentId);
  const seg = segments[i]!;
  const tokens = tokenize(text);
  if (!tokens.length) return replaceAt(segments, i);
  const words = retimeWords(seg.words, tokens, { start: seg.start, end: seg.end });
  return replaceAt(segments, i, fitSegment({ ...seg, words }));
}

/** Fix one word. Text with spaces becomes several words sharing the word's time; empty deletes it. */
export function editWord(segments: readonly CaptionSegment[], segmentId: string, wordIndex: number, text: string): CaptionSegment[] {
  const i = indexOfSegment(segments, segmentId);
  const seg = segments[i]!;
  const word = seg.words[wordIndex];
  if (!word) return [...segments];
  const tokens = tokenize(text);
  if (!tokens.length) return deleteWord(segments, segmentId, wordIndex);
  const replacement = tokens.length === 1 ? [{ ...word, text: tokens[0]! }] : distribute(tokens, word.start, word.end);
  const words = [...seg.words.slice(0, wordIndex), ...replacement, ...seg.words.slice(wordIndex + 1)];
  return replaceAt(segments, i, fitSegment({ ...seg, words }));
}

export function deleteWord(segments: readonly CaptionSegment[], segmentId: string, wordIndex: number): CaptionSegment[] {
  const i = indexOfSegment(segments, segmentId);
  const seg = segments[i]!;
  const words = seg.words.filter((_, k) => k !== wordIndex);
  if (!words.length) return replaceAt(segments, i);
  return replaceAt(segments, i, fitSegment({ ...seg, words }));
}

/** Split a segment before `wordIndex` (1..words-1). Returns the input unchanged when impossible. */
export function splitSegment(segments: readonly CaptionSegment[], segmentId: string, wordIndex: number, newId: () => string = () => createId('seg')): CaptionSegment[] {
  const i = indexOfSegment(segments, segmentId);
  const seg = segments[i]!;
  if (wordIndex <= 0 || wordIndex >= seg.words.length) return [...segments];
  const a = fitSegment({ ...seg, words: seg.words.slice(0, wordIndex) });
  const b = fitSegment({ id: newId(), start: seg.words[wordIndex]!.start, end: seg.end, words: seg.words.slice(wordIndex) });
  return replaceAt(segments, i, { ...a, start: seg.start }, { ...b, end: seg.end });
}

/** Merge a segment with the next one. */
export function mergeWithNext(segments: readonly CaptionSegment[], segmentId: string): CaptionSegment[] {
  const i = indexOfSegment(segments, segmentId);
  const a = segments[i]!;
  const b = segments[i + 1];
  if (!b) return [...segments];
  const merged: CaptionSegment = { id: a.id, start: Math.min(a.start, b.start), end: Math.max(a.end, b.end), words: [...a.words, ...b.words] };
  return [...segments.slice(0, i), merged, ...segments.slice(i + 2)];
}

/**
 * Move a whole segment (and its words) by `delta` seconds, clamped so it never overlaps its
 * neighbours or goes before 0.
 */
export function shiftSegment(segments: readonly CaptionSegment[], segmentId: string, delta: number): CaptionSegment[] {
  const i = indexOfSegment(segments, segmentId);
  const seg = segments[i]!;
  const prevEnd = i > 0 ? segments[i - 1]!.end : 0;
  const nextStart = segments[i + 1]?.start ?? Number.POSITIVE_INFINITY;
  const d = Math.min(Math.max(delta, prevEnd - seg.start), nextStart - seg.end);
  if (Math.abs(d) < 1e-6) return [...segments];
  const moved: CaptionSegment = {
    ...seg,
    start: round(seg.start + d),
    end: round(seg.end + d),
    words: seg.words.map((w) => ({ ...w, start: round(w.start + d), end: round(w.end + d) })),
  };
  return replaceAt(segments, i, moved);
}

/** Shift every caption by `delta` (sync fix); times are clamped at 0. */
export function shiftAll(segments: readonly CaptionSegment[], delta: number): CaptionSegment[] {
  const min = segments.reduce((m, s) => Math.min(m, s.start), Number.POSITIVE_INFINITY);
  const d = Number.isFinite(min) ? Math.max(delta, -min) : delta;
  return segments.map((s) => ({
    ...s,
    start: round(s.start + d),
    end: round(s.end + d),
    words: s.words.map((w) => ({ ...w, start: round(w.start + d), end: round(w.end + d) })),
  }));
}

/**
 * Set one word's start/end (clamped between its neighbours inside the segment, min length
 * `MIN_WORD_SEC`). The segment bounds follow its words.
 */
export function setWordTiming(segments: readonly CaptionSegment[], segmentId: string, wordIndex: number, timing: { start?: number; end?: number }): CaptionSegment[] {
  const i = indexOfSegment(segments, segmentId);
  const seg = segments[i]!;
  const w = seg.words[wordIndex];
  if (!w) return [...segments];
  const lo = wordIndex > 0 ? seg.words[wordIndex - 1]!.end : i > 0 ? segments[i - 1]!.end : 0;
  const hi = seg.words[wordIndex + 1]?.start ?? segments[i + 1]?.start ?? Number.POSITIVE_INFINITY;
  let start = Math.min(Math.max(timing.start ?? w.start, lo), hi - MIN_WORD_SEC);
  let end = Math.max(Math.min(timing.end ?? w.end, hi), start + MIN_WORD_SEC);
  start = round(Math.max(lo, start));
  end = round(Math.min(hi, end));
  const words = seg.words.map((x, k) => (k === wordIndex ? { ...x, start, end } : x));
  return replaceAt(segments, i, fitSegment({ ...seg, words }));
}

export interface CaptionMatch {
  segmentId: string;
  /** Character offset in `segmentText(segment)`. */
  offset: number;
  length: number;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Find `query` in caption text (ی/ي and ک/ك insensitive, case-insensitive, whitespace-tolerant). */
export function findInCaptions(segments: readonly CaptionSegment[], query: string): CaptionMatch[] {
  const q = tokenize(query).map((t) => escapeRegExp(fold(t))).join('\\s+');
  if (!q) return [];
  const re = new RegExp(q, 'g');
  const out: CaptionMatch[] = [];
  for (const s of segments) {
    const text = fold(segmentText(s));
    for (const m of text.matchAll(re)) out.push({ segmentId: s.id, offset: m.index, length: m[0].length });
  }
  return out;
}

/** Replace every occurrence of `query` (see `findInCaptions`); timings of untouched words are kept. */
export function replaceInCaptions(segments: readonly CaptionSegment[], query: string, replacement: string): { segments: CaptionSegment[]; count: number } {
  const matches = findInCaptions(segments, query);
  if (!matches.length) return { segments: [...segments], count: 0 };
  let next = [...segments];
  const bySegment = new Map<string, CaptionMatch[]>();
  for (const m of matches) bySegment.set(m.segmentId, [...(bySegment.get(m.segmentId) ?? []), m]);
  for (const [segmentId, ms] of bySegment) {
    const seg = next.find((s) => s.id === segmentId);
    if (!seg) continue;
    let text = segmentText(seg);
    for (const m of [...ms].sort((a, b) => b.offset - a.offset)) text = text.slice(0, m.offset) + replacement + text.slice(m.offset + m.length);
    next = editSegmentText(next, segmentId, text);
  }
  return { segments: next, count: matches.length };
}

/**
 * Deterministic Persian clean-up of every word (ي/ك → ی/ک, kashida, stray bidi marks, Arabic
 * digits). Timings are untouched. Returns the number of words changed.
 */
export function normalizeCaptionWords(segments: readonly CaptionSegment[]): { segments: CaptionSegment[]; changed: number } {
  let changed = 0;
  const out = segments.map((s) => ({
    ...s,
    words: s.words.map((w) => {
      const text = normalizePersian(w.text, { zwnj: false }) || w.text;
      if (text !== w.text) changed++;
      return text === w.text ? w : { ...w, text };
    }),
  }));
  return { segments: changed ? out : [...segments], changed };
}

/** Apply corrections addressed by the flat word index (order of `segments.flatMap(s => s.words)`). */
export function applyWordCorrections(segments: readonly CaptionSegment[], corrections: readonly { index: number; text: string }[]): { segments: CaptionSegment[]; changed: number } {
  const map = new Map(corrections.map((c) => [c.index, c.text.trim()]));
  let index = 0;
  let changed = 0;
  const out = segments.map((s) => ({
    ...s,
    words: s.words.map((w) => {
      const fix = map.get(index++);
      if (!fix || fix === w.text || /\s/.test(fix)) return w;
      changed++;
      return { ...w, text: fix };
    }),
  }));
  return { segments: changed ? out : [...segments], changed };
}

/** Default caption config used when a project gets captions for the first time. */
export const DEFAULT_CAPTIONS: Omit<CaptionsConfig, 'segments'> = {
  styleId: 'caption.karaoke',
  position: 'bottom',
  fontScale: 1,
  enabled: true,
};

/** Document with new caption settings/segments (creates the captions block when missing). */
export function withCaptions(doc: ProjectDoc, patch: Partial<CaptionsConfig>): ProjectDoc {
  const current: CaptionsConfig = doc.captions ?? { ...DEFAULT_CAPTIONS, segments: [] };
  const captions: CaptionsConfig = { ...current, ...patch };
  const end = captions.segments.reduce((m, s) => Math.max(m, s.end), 0);
  return { ...doc, captions, duration: Math.max(computeContentDuration(doc), end) };
}

// ---------------------------------------------------------------------------
// Caption style params (`captions.params`)
// ---------------------------------------------------------------------------

/**
 * Params the caption style panel does not show in the generated form: the active-word colour is
 * the existing `captions.highlightColor` swatch row (it wins over the style param in the
 * composer) and image params are not supported for captions.
 */
export function editableCaptionParams(params: readonly ParamDef[]): ParamDef[] {
  return params.filter((p) => p.key !== 'highlightColor' && p.type !== 'image');
}

/** A value that the composer accepts for this param, or undefined (mirrors its filtering). */
export function coerceCaptionParam(p: ParamDef, value: MotionParamValue): MotionParamValue | undefined {
  switch (p.type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, value)) : undefined;
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined;
    case 'select':
      return typeof value === 'string' && p.options.some((o) => o.value === value) ? value : undefined;
    case 'text':
    case 'textarea':
      return typeof value === 'string' ? (p.maxLength ? value.slice(0, p.maxLength) : value) : undefined;
    case 'color':
      return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;
    case 'font':
      return typeof value === 'string' ? value : undefined;
    case 'image':
      return undefined;
  }
}

function isDefault(p: ParamDef, v: MotionParamValue): boolean {
  return p.type === 'color' && typeof v === 'string' && typeof p.default === 'string' ? v.toLowerCase() === p.default.toLowerCase() : v === p.default;
}

/** Params of `raw` that the style declares with an acceptable value; undefined when none are left. */
export function pruneCaptionParams(raw: Record<string, MotionParamValue> | undefined, params: readonly ParamDef[]): Record<string, MotionParamValue> | undefined {
  if (!raw) return undefined;
  const defs = new Map(params.map((p) => [p.key, p]));
  const out: Record<string, MotionParamValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    const def = defs.get(key);
    const v = def ? coerceCaptionParam(def, value) : undefined;
    if (v !== undefined && !isDefault(def!, v)) out[key] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Form values: the stored overrides on top of the style's defaults. */
export function captionParamValues(params: readonly ParamDef[], raw: Record<string, MotionParamValue> | undefined): Record<string, MotionParamValue> {
  const out: Record<string, MotionParamValue> = {};
  for (const p of params) out[p.key] = raw?.[p.key] ?? p.default;
  return out;
}

/**
 * Sets one style param. A value equal to the default removes the override so documents only
 * carry real changes; the `params` field disappears when empty.
 */
export function setCaptionParam(doc: ProjectDoc, params: readonly ParamDef[], key: string, value: MotionParamValue): ProjectDoc {
  const def = params.find((p) => p.key === key);
  const v = def ? coerceCaptionParam(def, value) : undefined;
  if (!def || v === undefined) return doc;
  const next: Record<string, MotionParamValue> = { ...(doc.captions?.params ?? {}) };
  if (isDefault(def, v)) delete next[key];
  else next[key] = v;
  return withCaptionParams(doc, Object.keys(next).length ? next : undefined);
}

/** New caption style: switch `styleId` and keep only the overrides the new style understands. */
export function switchCaptionStyle(doc: ProjectDoc, styleId: string, params: readonly ParamDef[]): ProjectDoc {
  const next = withCaptions(doc, { styleId });
  return withCaptionParams(next, pruneCaptionParams(next.captions?.params, params));
}

export function withCaptionParams(doc: ProjectDoc, params: Record<string, MotionParamValue> | undefined): ProjectDoc {
  const next = withCaptions(doc, {});
  const captions = { ...next.captions! };
  if (params) captions.params = params;
  else delete captions.params;
  return { ...next, captions };
}
