import { formatNumber, normalizePersian, toEnglishDigits, toPersianDigits } from '@tadvingari/shared';

/**
 * Format a user-entered price for display: digit-only input (any digit script, with or without
 * separators) becomes grouped Persian digits (`490000` → `۴۹۰٬۰۰۰`); free text such as
 * `۴۹۰ هزار` keeps its words and only has its digits converted.
 */
export function formatPrice(value: unknown): string {
  const raw = normalizePersian(String(value ?? ''));
  if (!raw) return '';
  const ascii = toEnglishDigits(raw).replace(/[,٬،\s]/g, '');
  if (/^\d+$/.test(ascii)) return formatNumber(Number(ascii));
  if (/^\d+[.٫]\d+$/.test(ascii)) {
    const [int, frac] = ascii.split(/[.٫]/) as [string, string];
    return `${formatNumber(Number(int))}٫${toPersianDigits(frac)}`;
  }
  return toPersianDigits(raw);
}

/** Discount percentage → `۳۰٪`; clamps to 1..99. */
export function formatPercent(value: unknown): string {
  const n = Math.round(Number(toEnglishDigits(String(value ?? '')).replace(/[٪%\s]/g, '')));
  if (!Number.isFinite(n) || n <= 0) return '';
  return `${toPersianDigits(Math.min(99, n))}٪`;
}

/** Normalise free text for display: Persian normalization + Persian digits. */
export function displayText(value: unknown): string {
  return toPersianDigits(normalizePersian(String(value ?? ''), { collapseWhitespace: false }).trim());
}

export interface FitOptions {
  /** Width of the text box in px. */
  boxWidth: number;
  /** Preferred (maximum) font size in px. */
  max: number;
  /** Smallest acceptable font size in px. */
  min: number;
  /** Lines the text may wrap to. */
  maxLines?: number;
  /** Average glyph advance in em (Vazirmatn Black Persian ≈ 0.47, regular ≈ 0.4). */
  charEm?: number;
}

/**
 * Deterministic font-size estimate that keeps a string inside `maxLines` lines of `boxWidth`.
 * Prefers fewer lines: the first line count whose size is at least 72 % of `max` wins.
 * Runs in TS (not the browser) so it is independent of font-loading timing.
 */
export function fitFontSize(text: string, opts: FitOptions): number {
  const { boxWidth, max, min, maxLines = 2, charEm = 0.47 } = opts;
  const clean = text.replace(/\u200c/g, '').trim();
  if (!clean) return max;
  const chars = [...clean].length;
  const longestWord = Math.max(...clean.split(/\s+/).map((w) => [...w].length));
  const byWord = boxWidth / (longestWord * charEm * 1.04);
  let size = min;
  for (let lines = 1; lines <= maxLines; lines++) {
    // Wrapping wastes some space on every extra line; 0.86 is an empirical fill ratio.
    const fill = lines === 1 ? 0.96 : 0.86;
    const byArea = (boxWidth * lines * fill) / (chars * charEm);
    size = Math.max(min, Math.min(max, byArea, byWord));
    if (size >= max * 0.72) break;
  }
  return Math.round(size);
}

/** Split text into display lines on explicit newlines (textarea params). */
export function splitLines(text: string, maxLines: number): string[] {
  return text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, maxLines);
}
