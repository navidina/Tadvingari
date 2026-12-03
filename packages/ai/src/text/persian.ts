import { normalizePersian, containsPersian, ZWNJ, type NormalizeOptions, type Word } from '@tadvingari/shared';
import { round } from '../util';

/*
 * Persian transcript post-processing. Character-level normalization lives in
 * `@tadvingari/shared` (`normalizePersian`); this module adds word-level fixes for STT output
 * (whisper splits prefixes/suffixes and punctuation into separate tokens) and punctuation.
 */

export { normalizePersian };

const PUNCT_ONLY_RE = /^[\s.,،؛;:!?؟…»)\]}"'«(\[{-]+$/u;
const LEADING_OPEN_RE = /^[«("'[{]+$/u;
const PREFIXES = new Set(['می', 'نمی', 'بی']);
const SUFFIXES = new Set(['ها', 'های', 'هایی', 'هایم', 'هایت', 'هایش', 'هایمان', 'هایتان', 'هایشان', 'تر', 'ترین', 'ام', 'اید', 'ایم']);
/** Letters that do not join to the next letter — ZWNJ after them is meaningless. */
const NON_JOINING = new Set(['ا', 'آ', 'د', 'ذ', 'ر', 'ز', 'ژ', 'و', 'ؤ', 'ء', 'ة']);

/**
 * Persian punctuation fixes for text with Persian letters: `,`→`،`, `;`→`؛`, `?`→`؟`,
 * no space before punctuation, one space after, straight quotes → «», ellipsis normalization.
 * Latin-only strings are returned unchanged. Decimal separators between digits are kept.
 */
export function fixPersianPunctuation(input: string): string {
  if (!containsPersian(input)) return input;
  let s = input;
  s = s.replace(/(?<![0-9۰-۹]),|,(?![0-9۰-۹])/g, '،');
  s = s.replace(/;/g, '؛');
  s = s.replace(/\?/g, '؟');
  s = s.replace(/\.{3,}|…/g, '…');
  // "text" → «text» (only balanced pairs on one line)
  s = s.replace(/"([^"\n]+)"/g, '«$1»');
  // no space before closing punctuation, single space after when followed by a letter
  s = s.replace(/\s+([،؛:؟!.…»)])/g, '$1');
  s = s.replace(/([«(])\s+/g, '$1');
  s = s.replace(/([،؛؟!…])(?=[^\s\d۰-۹،؛؟!.…»)])/g, '$1 ');
  s = s.replace(/([.:])(?=[؀-ۿ])/g, '$1 ');
  s = s.replace(/([؟!])\1+/g, '$1');
  s = s.replace(/ {2,}/g, ' ');
  return s.trim();
}

export interface TranscriptNormalizeOptions extends NormalizeOptions {
  /** Merge split `می/نمی` prefixes and `ها/تر/ترین` suffixes into one word with ZWNJ. Default true. */
  joinAffixes?: boolean;
  /** Apply fixPersianPunctuation to each word. Default true. */
  punctuation?: boolean;
}

function joinWithZwnj(a: string, b: string): string {
  const last = a.at(-1) ?? '';
  return NON_JOINING.has(last) ? `${a}${b}` : `${a}${ZWNJ}${b}`;
}

function mergeWords(a: Word, b: Word, text: string): Word {
  const merged: Word = { text, start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };
  const conf = [a.confidence, b.confidence].filter((c): c is number => c !== undefined);
  if (conf.length) merged.confidence = Math.min(...conf);
  return merged;
}

/**
 * Normalize STT words while keeping timings: character normalization, punctuation-only tokens
 * attached to the neighbouring word, split affixes rejoined with ZWNJ, empty tokens dropped,
 * times sorted and made monotonic.
 */
export function normalizeTranscriptWords(words: readonly Word[], opts: TranscriptNormalizeOptions = {}): Word[] {
  const { joinAffixes = true, punctuation = true, ...norm } = opts;
  const sorted = [...words]
    .map((w) => ({ ...w, start: Math.max(0, w.start), end: Math.max(w.start, w.end) }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Word[] = [];
  let pendingOpen = '';
  for (const raw of sorted) {
    let text = normalizePersian(raw.text, { collapseWhitespace: true, ...norm }).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (PUNCT_ONLY_RE.test(text)) {
      if (LEADING_OPEN_RE.test(text)) {
        pendingOpen += text;
        continue;
      }
      const prev = out.at(-1);
      if (prev) out[out.length - 1] = { ...prev, text: prev.text + text, end: Math.max(prev.end, raw.end) };
      continue;
    }
    if (pendingOpen) {
      text = pendingOpen + text;
      pendingOpen = '';
    }
    const word: Word = { text, start: raw.start, end: raw.end };
    if (raw.confidence !== undefined) word.confidence = raw.confidence;
    const prev = out.at(-1);
    if (joinAffixes && prev) {
      if (PREFIXES.has(prev.text) && containsPersian(text) && prev.text !== 'بی') {
        out[out.length - 1] = mergeWords(prev, word, `${prev.text}${ZWNJ}${text}`);
        continue;
      }
      if (SUFFIXES.has(text) && containsPersian(prev.text) && !/[.،؛؟!:»)]$/.test(prev.text)) {
        out[out.length - 1] = mergeWords(prev, word, joinWithZwnj(prev.text, text));
        continue;
      }
    }
    out.push(word);
  }
  // enforce monotonic, non-overlapping timings
  for (let i = 0; i < out.length; i++) {
    const w = out[i]!;
    const prev = out[i - 1];
    let start = w.start;
    if (prev && start < prev.end) start = prev.end;
    const end = Math.max(start, w.end);
    out[i] = { ...w, text: punctuation ? fixPersianPunctuation(w.text) : w.text, start: round(start), end: round(end) };
  }
  return out;
}

const QUESTION_STARTERS = new Set(['آیا', 'چرا', 'چطور', 'چگونه', 'کجا', 'کی', 'چه', 'چی', 'کدام', 'چند', 'مگه', 'مگر']);

/**
 * Heuristic punctuation for unpunctuated transcripts: a sentence ends at a pause ≥ `pauseSec`
 * (or the last word) and gets `؟` if it starts with a question word, otherwise `.`.
 * Words that already end in punctuation are left alone.
 */
export function autoPunctuateWords(words: readonly Word[], opts: { pauseSec?: number } = {}): Word[] {
  const pause = opts.pauseSec ?? 0.7;
  const out = words.map((w) => ({ ...w }));
  let sentenceStart = 0;
  for (let i = 0; i < out.length; i++) {
    const w = out[i]!;
    const next = out[i + 1];
    const isEnd = !next || next.start - w.end >= pause;
    if (!isEnd) continue;
    if (containsPersian(w.text) && !/[.،؛؟!:…»)]$/.test(w.text)) {
      const first = out[sentenceStart]!.text.replace(/^[«(]/, '');
      w.text += QUESTION_STARTERS.has(first) ? '؟' : '.';
    }
    sentenceStart = i + 1;
  }
  return out;
}

/** Plain text of words (single spaces). */
export function wordsToText(words: readonly Pick<Word, 'text'>[]): string {
  return words
    .map((w) => w.text)
    .join(' ')
    .replace(/ +/g, ' ')
    .trim();
}
