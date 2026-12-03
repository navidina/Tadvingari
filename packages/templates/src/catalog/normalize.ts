import { searchKey } from '@tadvingari/shared';

/*
 * Search normalization for Persian template search. Builds on the shared `searchKey` (Arabic
 * ي/ك → ی/ک, ZWNJ → space, ASCII digits, lowercase) and additionally folds alef/hamza variants,
 * strips punctuation and offers a "compact" form so `کتاب‌ها`, `کتاب ها` and `کتابها` all meet.
 */

const PUNCT_RE = /[.,،؛;:!?؟«»"'()[\]{}<>\-_/\\|+*#@&%^~`=…٪%]+/g;

/** Normalize a string for matching: folded letters, no punctuation, single spaces. */
export function normalizeForSearch(input: string): string {
  return searchKey(String(input ?? ''))
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی')
    .replace(/ء/g, '')
    .replace(/ٔ/g, '')
    .replace(PUNCT_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The same text with all spaces removed (half-space / no-space variants meet here). */
export function compact(normalized: string): string {
  return normalized.replace(/\s+/g, '');
}

/** Split a query into normalized tokens. */
export function tokenize(input: string): string[] {
  const n = normalizeForSearch(input);
  return n ? n.split(' ') : [];
}

const SUFFIXES = ['هایی', 'های', 'ها', 'ترین', 'تر', 'ای', 'ی', 'ان', 'ات'];

/**
 * Light Persian stemmer: strips one plural/adjectival suffix when a reasonable stem (≥ 2 letters)
 * remains. Latin tokens get a trailing plural `s` removed.
 */
export function stem(token: string): string {
  if (/^[a-z0-9]+$/.test(token)) return token.length > 3 && token.endsWith('s') ? token.slice(0, -1) : token;
  for (const suf of SUFFIXES) {
    if (token.length - suf.length >= 2 && token.endsWith(suf)) return token.slice(0, -suf.length);
  }
  return token;
}
