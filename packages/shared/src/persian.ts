/*
 * Persian text utilities: digit conversion, normalization, direction detection.
 * Pure functions, safe in browser and Node.
 */

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export const ZWNJ = '\u200c';

/** Convert ASCII and Arabic-Indic digits to Persian digits (۰-۹). */
export function toPersianDigits(input: string | number): string {
  return String(input).replace(/[0-9٠-٩]/g, (ch) => {
    const ascii = ch.charCodeAt(0) - 48;
    if (ascii >= 0 && ascii <= 9) return PERSIAN_DIGITS[ascii]!;
    return PERSIAN_DIGITS[ARABIC_DIGITS.indexOf(ch)]!;
  });
}

/** Convert Persian and Arabic-Indic digits to ASCII digits. */
export function toEnglishDigits(input: string | number): string {
  return String(input).replace(/[۰-۹٠-٩]/g, (ch) => {
    const p = PERSIAN_DIGITS.indexOf(ch);
    return String(p >= 0 ? p : ARABIC_DIGITS.indexOf(ch));
  });
}

export interface NormalizeOptions {
  /** Fix half-spaces: `می ` / `نمی ` prefixes and `ها/های/تر/ترین` suffixes. Default true. */
  zwnj?: boolean;
  /** Remove Arabic tatweel/kashida (ـ). Default true. */
  removeKashida?: boolean;
  /** Remove Arabic diacritics (harakat). Default false. */
  removeDiacritics?: boolean;
  /** Digit handling. Default 'keep' (Arabic-Indic digits still become Persian). */
  digits?: 'keep' | 'persian' | 'english';
  /** Collapse runs of whitespace and trim. Default true. */
  collapseWhitespace?: boolean;
}

const CHAR_MAP: Record<string, string> = {
  ي: 'ی',
  ى: 'ی',
  ك: 'ک',
  ة: 'ه',
  ۀ: 'هٔ',
};

const DIACRITICS_RE = /[ً-ْٰ]/g;
const BIDI_MARKS_RE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const PERSIAN_LETTER = '[؀-ۿ]';

/**
 * Normalize Persian text for storage, search and rendering:
 * Arabic ي/ك → Persian ی/ک, stray bidi marks removed, ZWNJ cleaned and fixed for common
 * affixes, optional kashida/diacritics removal, digit conversion and whitespace collapse.
 */
export function normalizePersian(input: string, options: NormalizeOptions = {}): string {
  const {
    zwnj = true,
    removeKashida = true,
    removeDiacritics = false,
    digits = 'keep',
    collapseWhitespace = true,
  } = options;

  let s = input.replace(/[يىكةۀ]/g, (ch) => CHAR_MAP[ch] ?? ch);
  s = s.replace(BIDI_MARKS_RE, '');
  if (removeKashida) s = s.replace(/ـ+/g, '');
  if (removeDiacritics) s = s.replace(DIACRITICS_RE, '');

  if (digits === 'persian') s = toPersianDigits(s);
  else if (digits === 'english') s = toEnglishDigits(s);
  else s = s.replace(/[٠-٩]/g, (ch) => toPersianDigits(toEnglishDigits(ch)));

  if (collapseWhitespace) s = s.replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').trim();

  // ZWNJ hygiene: collapse repeats, drop ZWNJ next to spaces / at edges / after non-joining chars.
  s = s.replace(/\u200c{2,}/g, ZWNJ);
  s = s.replace(/\s*\u200c\s*(?=\s)|(?<=\s)\u200c|^\u200c|\u200c$/gm, '');

  if (zwnj) {
    // Prefixes: "می رود" → "می‌رود", "نمی خواهم" → "نمی‌خواهم"
    s = s.replace(new RegExp(`(^|[\\s(«"])(ن?می) (?=${PERSIAN_LETTER})`, 'g'), `$1$2${ZWNJ}`);
    // Suffixes: "کتاب ها" → "کتاب‌ها", "بزرگ تر" → "بزرگ‌تر"
    s = s.replace(
      new RegExp(`(${PERSIAN_LETTER}) (ها|های|هایی|هایم|هایت|هایش|هایمان|هایتان|هایشان|تر|ترین)(?=$|[\\s.,،؛:!?؟)»"])`, 'g'),
      `$1${ZWNJ}$2`,
    );
  }
  return s;
}

/** Lowercase-free key for search/dedup: normalized, no ZWNJ, no diacritics, ASCII digits. */
export function searchKey(input: string): string {
  return normalizePersian(input, { zwnj: false, removeDiacritics: true, digits: 'english' })
    .replace(/\u200c/g, ' ')
    .toLowerCase();
}

const RTL_CHAR_RE = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const LTR_CHAR_RE = /[A-Za-zÀ-ɏ]/;

/** True if the string contains any Persian/Arabic letter. */
export function containsPersian(input: string): boolean {
  return /[؀-ۿ]/.test(input);
}

/** Base direction from the first strong character (like `dir="auto"`). Defaults to 'rtl'. */
export function detectDirection(input: string): 'rtl' | 'ltr' {
  for (const ch of input) {
    if (RTL_CHAR_RE.test(ch)) return 'rtl';
    if (LTR_CHAR_RE.test(ch)) return 'ltr';
  }
  return 'rtl';
}

/** Persian ordinal word for 1..10 and `<n>` + ZWNJ + `ام` beyond (used in UI copy). */
export function persianOrdinal(n: number): string {
  const words = ['اول', 'دوم', 'سوم', 'چهارم', 'پنجم', 'ششم', 'هفتم', 'هشتم', 'نهم', 'دهم'];
  if (n >= 1 && n <= 10) return words[n - 1]!;
  return `${toPersianDigits(n)}${ZWNJ}ام`;
}
