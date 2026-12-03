/*
 * Persian text normalization for ASR scoring.
 *
 * WER on Persian is extremely sensitive to orthographic variation that has nothing to do with
 * recognition quality: Arabic vs Persian yeh/kaf, ZWNJ vs space vs nothing ("می‌روم" / "می روم" /
 * "میروم"), Persian vs ASCII digits, punctuation, diacritics and kashida. Both the reference and
 * every hypothesis go through exactly the same `normalizeForScoring` before alignment, so only real
 * lexical differences are counted as errors.
 */
import { normalizePersian } from '@tadvingari/shared';
import { numberToPersianWords } from './numbers';

export type ZwnjPolicy = 'join' | 'space' | 'keep';

export interface ScoringNormalizeOptions {
  /**
   * How to treat ZWNJ (half-space). `join` (default) removes it so "می‌روم", "می روم" (fixed by the
   * affix rules first) and "میروم" all become "میروم"; `space` turns it into a word boundary;
   * `keep` leaves it as a character.
   */
  zwnj?: ZwnjPolicy;
  /** Spell digit sequences as Persian words ("۱۲" → "دوازده") so digits vs words match. Default true. */
  numberWords?: boolean;
  /** Map hamza/madda variants (أ إ ٱ → ا, ؤ → و, ئ → ی, آ → ا). Default true. */
  foldHamza?: boolean;
  /** Map final heh variants (ة ۀ → ه). Default true. */
  foldHeh?: boolean;
  /** Tokens removed after normalization (hesitations such as "اِم", "اوم"). Default none. */
  dropTokens?: readonly string[];
  /** Lowercase Latin letters. Default true. */
  lowercase?: boolean;
}

/** Common Persian hesitation/filler tokens (use with `dropTokens` when references omit them). */
export const PERSIAN_FILLERS: readonly string[] = ['ام', 'اوم', 'اه', 'ا', 'هوم', 'ممم', 'اممم'];

const DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const BIDI_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const KASHIDA_RE = /ـ+/g;
// Everything that is not a letter, mark, digit, ZWNJ or whitespace is punctuation/symbol.
const PUNCT_RE = /[^\p{L}\p{M}\p{N}\u200C\uE000\s]/gu;
/** Private-use placeholder protecting decimal points from punctuation stripping. */
const DECIMAL_MARK = '\uE000';
const DIGIT_RUN_RE = /\d+(?:[.]\d+)?/g;

/** ASCII digits for Persian (۰-۹) and Arabic-Indic (٠-٩) digits. */
export function asciiDigits(input: string): string {
  return input.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/**
 * Normalize a transcript for WER/CER scoring. Deterministic and idempotent:
 * `normalizeForScoring(normalizeForScoring(x)) === normalizeForScoring(x)`.
 */
export function normalizeForScoring(input: string, options: ScoringNormalizeOptions = {}): string {
  const { zwnj = 'join', numberWords = true, foldHamza = true, foldHeh = true, dropTokens = [], lowercase = true } = options;

  // Compatibility forms (Arabic presentation forms, full-width chars) → base characters.
  let s = input.normalize('NFKC').replace(BIDI_RE, '');
  s = s.replace(DIACRITICS_RE, '').replace(KASHIDA_RE, '');
  // Variant letters before the shared normalizer so its affix rules see Persian letters.
  s = s.replace(/[يى]/g, 'ی').replace(/ك/g, 'ک');
  if (foldHeh) s = s.replace(/[ةۀ]/g, 'ه').replace(/ه\u0654/g, 'ه');
  if (foldHamza) s = s.replace(/[أإٱآ]/g, 'ا').replace(/ؤ/g, 'و').replace(/ئ/g, 'ی').replace(/ء/g, '');

  // Digits: unify to ASCII; drop thousands separators inside numbers; Persian decimal sep → '.'.
  s = asciiDigits(s);
  s = s.replace(/(\d)[٬,'’](?=\d{3}\b)/g, '$1').replace(/(\d)[٫/](?=\d)/g, '$1.');
  s = s.replace(/(\d)\.(?=\d)/g, `$1${DECIMAL_MARK}`);

  // Punctuation → space (keeps ZWNJ), then shared normalizer for whitespace + ZWNJ affix fixes.
  s = s.replace(PUNCT_RE, ' ');
  s = normalizePersian(s, { zwnj: true, removeKashida: true, removeDiacritics: true, digits: 'english', collapseWhitespace: true });
  // Undo the shared normalizer's ۀ → هٔ mapping (foldHeh) and re-strip any hamza-above it adds.
  if (foldHeh) s = s.replace(/ه\u0654/g, 'ه');

  s = s.split(DECIMAL_MARK).join('.');
  if (numberWords) {
    s = s.replace(DIGIT_RUN_RE, (m) => ` ${numberToPersianWords(m)} `);
  }

  if (zwnj === 'join') s = s.replace(/\u200C/g, '');
  else if (zwnj === 'space') s = s.replace(/\u200C/g, ' ');

  if (lowercase) s = s.toLowerCase();
  s = s.replace(/\s+/g, ' ').trim();

  if (dropTokens.length > 0) {
    const drop = new Set(dropTokens.map((t) => normalizeForScoring(t, { ...options, dropTokens: [] })));
    s = s
      .split(' ')
      .filter((w) => w.length > 0 && !drop.has(w))
      .join(' ');
  }
  return s;
}

/** Whitespace tokenization of an already normalized string. */
export function tokenize(normalized: string): string[] {
  return normalized.length === 0 ? [] : normalized.split(' ');
}
