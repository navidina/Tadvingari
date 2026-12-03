import { describe, expect, it } from 'vitest';
import {
  dateToJalali,
  endOfJalaliMonth,
  formatJalali,
  formatJalaliLong,
  formatRelativeFa,
  isLeapJalaliYear,
  isValidJalaliDate,
  jalaliMonthKey,
  jalaliMonthLength,
  jalaliToDate,
  parseJalali,
  startOfJalaliMonth,
  toGregorian,
  toJalali,
} from '../src/index';

describe('Jalali conversion', () => {
  it.each([
    [2024, 3, 20, 1403, 1, 1],
    [2025, 3, 21, 1404, 1, 1],
    [2026, 3, 21, 1405, 1, 1],
    [2025, 3, 20, 1403, 12, 30],
    [2026, 12, 22, 1405, 10, 1],
    [2026, 12, 3, 1405, 9, 12],
    [1979, 2, 11, 1357, 11, 22],
    [2000, 1, 1, 1378, 10, 11],
  ])('%i-%i-%i ⇄ %i/%i/%i', (gy, gm, gd, jy, jm, jd) => {
    expect(toJalali(gy, gm, gd)).toEqual({ jy, jm, jd });
    expect(toGregorian(jy, jm, jd)).toEqual({ gy, gm, gd });
  });

  it('round-trips every day across several years', () => {
    const start = Date.UTC(2020, 0, 1);
    for (let i = 0; i < 365 * 8; i++) {
      const d = new Date(start + i * 86_400_000);
      const g = { gy: d.getUTCFullYear(), gm: d.getUTCMonth() + 1, gd: d.getUTCDate() };
      const j = toJalali(g.gy, g.gm, g.gd);
      expect(isValidJalaliDate(j.jy, j.jm, j.jd)).toBe(true);
      expect(toGregorian(j.jy, j.jm, j.jd)).toEqual(g);
    }
  });

  it('leap years and month lengths', () => {
    expect(isLeapJalaliYear(1403)).toBe(true);
    expect(isLeapJalaliYear(1404)).toBe(false);
    expect(jalaliMonthLength(1403, 12)).toBe(30);
    expect(jalaliMonthLength(1404, 12)).toBe(29);
    expect(jalaliMonthLength(1404, 1)).toBe(31);
    expect(jalaliMonthLength(1404, 7)).toBe(30);
    expect(isValidJalaliDate(1404, 12, 30)).toBe(false);
  });
});

describe('Tehran time & formatting', () => {
  // 2026-12-21T21:00:00Z = 2026-12-22 00:30 Tehran = 1 Dey 1405
  const instant = new Date('2026-12-21T21:00:00Z');

  it('uses Tehran wall clock (UTC+03:30)', () => {
    expect(dateToJalali(instant)).toEqual({ jy: 1405, jm: 10, jd: 1 });
    expect(dateToJalali(new Date('2026-12-21T20:00:00Z'))).toEqual({ jy: 1405, jm: 9, jd: 30 });
  });

  it('formats patterns with Persian digits', () => {
    expect(formatJalali(instant)).toBe('۱۴۰۵/۱۰/۰۱');
    expect(formatJalali(instant, 'YYYY-MM-DD HH:mm', { persianDigits: false })).toBe('1405-10-01 00:30');
    expect(formatJalali(instant, 'dddd D MMMM YYYY')).toBe('سه\u200cشنبه ۱ دی ۱۴۰۵');
    expect(formatJalaliLong(instant)).toBe('۱ دی ۱۴۰۵');
    expect(formatJalali(instant, '[ساعت] HH:mm')).toBe('ساعت ۰۰:۳۰');
  });

  it('month boundaries', () => {
    expect(jalaliToDate(1405, 10, 1).toISOString()).toBe('2026-12-21T20:30:00.000Z');
    expect(startOfJalaliMonth(new Date('2027-01-05T12:00:00Z')).toISOString()).toBe('2026-12-21T20:30:00.000Z');
    expect(endOfJalaliMonth(instant).toISOString()).toBe(jalaliToDate(1405, 11, 1).toISOString());
    expect(endOfJalaliMonth(jalaliToDate(1404, 12, 5))).toEqual(jalaliToDate(1405, 1, 1));
    expect(jalaliMonthKey(instant)).toBe('1405-10');
  });

  it('parses Jalali strings', () => {
    expect(parseJalali('۱۴۰۵/۱۰/۱۲')).toEqual({ jy: 1405, jm: 10, jd: 12 });
    expect(parseJalali('1403-12-30')).toEqual({ jy: 1403, jm: 12, jd: 30 });
    expect(parseJalali('1404-12-30')).toBeNull();
    expect(parseJalali('nope')).toBeNull();
  });

  it('relative time', () => {
    const now = new Date('2026-12-03T10:00:00Z');
    expect(formatRelativeFa(new Date('2026-12-03T09:59:50Z'), now)).toBe('لحظاتی پیش');
    expect(formatRelativeFa(new Date('2026-12-03T09:55:00Z'), now)).toBe('۵ دقیقه پیش');
    expect(formatRelativeFa(new Date('2026-12-01T10:00:00Z'), now)).toBe('۲ روز پیش');
  });
});
