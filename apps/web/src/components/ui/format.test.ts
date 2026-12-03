import { describe, expect, it } from 'vitest';
import { aspectRatioCss, daysUntil, faClock, faDate, faDuration, faNum, faPercent, signedTokens, tokens, toman } from './format';

describe('format', () => {
  it('formats numbers with Persian digits and grouping', () => {
    expect(faNum(12500)).toBe('۱۲٬۵۰۰');
    expect(faNum(0)).toBe('۰');
    expect(faNum(null)).toBe('—');
    expect(faNum(Number.NaN)).toBe('—');
    expect(faNum(12.0, 1)).toBe('۱۲');
    expect(faNum(12.5, 1)).toBe('۱۲٫۵');
  });

  it('shows Rial amounts as Toman', () => {
    expect(toman(1_250_000)).toContain('۱۲۵٬۰۰۰');
    expect(toman(1_250_000)).toContain('تومان');
    expect(toman(undefined)).toBe('—');
  });

  it('formats tokens, signed deltas and percents', () => {
    expect(tokens(50)).toBe('۵۰ توکن');
    expect(signedTokens(50)).toBe('+۵۰');
    expect(signedTokens(-3)).toBe('−۳');
    expect(signedTokens(0)).toBe('۰');
    expect(faPercent(0.652, 1)).toBe('۶۵٫۲٪');
    expect(faPercent(null)).toBe('—');
  });

  it('formats Jalali dates in Tehran time', () => {
    // 2025-03-20T21:00Z is 1404/01/01 00:30 in Tehran (Nowruz).
    expect(faDate('2025-03-20T21:00:00Z')).toBe('۱۴۰۴/۰۱/۰۱');
    expect(faDate('not a date')).toBe('—');
  });

  it('formats durations and clocks', () => {
    expect(faDuration(75)).toBe('۱:۱۵');
    expect(faDuration(3725)).toBe('۱:۰۲:۰۵');
    expect(faClock(65)).toBe('۰۱:۰۵');
    expect(faClock(-4)).toBe('۰۰:۰۰');
  });

  it('computes days until a date and CSS aspect ratios', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    expect(daysUntil('2026-01-11T00:00:00Z', now)).toBe(10);
    expect(daysUntil('2025-12-30T00:00:00Z', now)).toBe(-2);
    expect(aspectRatioCss('9:16')).toBe('9 / 16');
    expect(aspectRatioCss('16:9')).toBe('16 / 9');
  });
});
