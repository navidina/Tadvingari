import { containsPersian, detectDirection, formatNumber, toPersianDigits } from '@tadvingari/shared';
import { escapeHtml } from '../util';

/*
 * Text helpers for Persian motion typography.
 *
 * Shaping rule: Persian letters join, so text is only ever animated per WORD. Each word is one
 * inline-block span holding the whole word (ZWNJ and diacritics intact); spaces between words stay
 * as real text so lines can wrap. Never use letter-spacing or per-letter spans on Persian text.
 */

const ZWNJ = '‌';

/** Split text into words on whitespace; ZWNJ (half-space) is not whitespace and is kept. */
export function splitWords(text: string): string[] {
  return text
    .replace(/[‎‏‪-‮⁦-⁩]/g, '')
    .split(/[ \t\r\n  -​  　]+/)
    .map((w) => w.replace(new RegExp(`^${ZWNJ}+|${ZWNJ}+$`, 'g'), ''))
    .filter(Boolean);
}

/** A word is laid out left-to-right when it has Latin letters and no Persian letters. */
export function isLtrWord(word: string): boolean {
  return !containsPersian(word) && detectDirection(word) === 'ltr';
}

/** Visible character count (ignores ZWNJ and combining marks) — used for width estimates. */
export function visibleLength(text: string): number {
  return [...text.replace(/[‌‍ً-ٰٟ]/g, '')].length;
}

export interface WordSpanOptions {
  /** Class of each word span (already instance-prefixed). */
  wordClass: string;
  /** Class of the span wrapping a run of LTR words (already prefixed). */
  ltrClass: string;
  /** Inner markup of a word; receives the escaped word and its index. */
  inner?: (escapedWord: string, index: number) => string;
  /** Extra attributes for the word span (e.g. data-i). */
  attrs?: (index: number) => string;
}

/**
 * Words → markup. Consecutive LTR words (English names, handles…) are wrapped in an isolated
 * `dir="ltr"` span so their order is not reversed inside the RTL paragraph; DOM order always
 * equals reading/timing order, so `querySelectorAll(word)` returns words in spoken order.
 */
export function wordsToHtml(words: readonly string[], opts: WordSpanOptions): string {
  const out: string[] = [];
  let ltrRun: string[] = [];
  const flush = () => {
    if (ltrRun.length) out.push(`<span class="${opts.ltrClass}" dir="ltr">${ltrRun.join(' ')}</span>`);
    ltrRun = [];
  };
  words.forEach((word, i) => {
    const escaped = escapeHtml(word);
    const inner = opts.inner ? opts.inner(escaped, i) : escaped;
    const attrs = opts.attrs ? ` ${opts.attrs(i)}` : '';
    const span = `<span class="${opts.wordClass}"${attrs}>${inner}</span>`;
    if (isLtrWord(word)) ltrRun.push(span);
    else {
      flush();
      out.push(span);
    }
  });
  flush();
  return out.join(' ');
}

/** Multi-line text (`\n`) → word spans with `<br>` between lines. Word indices run across lines. */
export function linesToHtml(text: string, opts: WordSpanOptions): { html: string; count: number } {
  const lines = text.split('\n').map(splitWords).filter((l) => l.length);
  let offset = 0;
  const html = lines
    .map((words) => {
      const base = offset;
      offset += words.length;
      return wordsToHtml(words, {
        ...opts,
        inner: opts.inner ? (w, i) => opts.inner!(w, base + i) : undefined,
        attrs: opts.attrs ? (i) => opts.attrs!(base + i) : undefined,
      });
    })
    .join('<br>');
  return { html, count: offset };
}

/** Escaped text with `<br>` for line breaks (static, not word-animated). */
export function textToHtml(text: string): string {
  return text
    .split('\n')
    .map((l) => escapeHtml(l))
    .join('<br>');
}

/** Persian digits for display. */
export function faDigits(value: string | number): string {
  return toPersianDigits(value);
}

/**
 * Parse a user-typed price ("۱٬۲۵۰٬۰۰۰", "1,250,000", "1250000") → integer, or null when the text
 * is not a plain number (then it is displayed verbatim).
 */
export function parsePrice(input: string): number | null {
  const ascii = input
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[٬,\s']/g, '');
  if (!/^\d{1,15}$/.test(ascii)) return null;
  const n = Number(ascii);
  return Number.isSafeInteger(n) ? n : null;
}

/** 1250000 → "۱٬۲۵۰٬۰۰۰"; non-numeric text → Persian digits only. */
export function formatPrice(input: string): string {
  const n = parsePrice(input);
  return n === null ? toPersianDigits(input) : formatNumber(n);
}

/** First visible letter (for monogram fallbacks). */
export function firstLetter(text: string): string {
  const ch = [...text.replace(/[\s‌]/g, '')][0];
  return ch ?? '';
}
