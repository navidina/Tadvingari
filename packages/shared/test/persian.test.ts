import { describe, expect, it } from 'vitest';
import {
  containsPersian,
  detectDirection,
  normalizePersian,
  persianOrdinal,
  searchKey,
  toEnglishDigits,
  toPersianDigits,
  ZWNJ,
} from '../src/index';

describe('digits', () => {
  it('converts ASCII and Arabic-Indic digits to Persian', () => {
    expect(toPersianDigits('1405/10/12')).toBe('۱۴۰۵/۱۰/۱۲');
    expect(toPersianDigits(1234567890)).toBe('۱۲۳۴۵۶۷۸۹۰');
    expect(toPersianDigits('٠١٢٣٤٥٦٧٨٩')).toBe('۰۱۲۳۴۵۶۷۸۹');
  });
  it('converts Persian and Arabic-Indic digits to ASCII', () => {
    expect(toEnglishDigits('۰۹۱۲۱۲۳۴۵۶۷')).toBe('09121234567');
    expect(toEnglishDigits('٣٤')).toBe('34');
    expect(toEnglishDigits('abc')).toBe('abc');
  });
});

describe('normalizePersian', () => {
  it('maps Arabic yeh/kaf to Persian', () => {
    expect(normalizePersian('علي كريمي')).toBe('علی کریمی');
  });
  it('removes kashida and collapses whitespace', () => {
    expect(normalizePersian('  سـلام    دنیا  ')).toBe('سلام دنیا');
  });
  it('fixes ZWNJ for می/نمی prefixes and plural/comparative suffixes', () => {
    expect(normalizePersian('من می روم و نمی خواهم')).toBe(`من می${ZWNJ}روم و نمی${ZWNJ}خواهم`);
    expect(normalizePersian('کتاب ها و بزرگ ترین')).toBe(`کتاب${ZWNJ}ها و بزرگ${ZWNJ}ترین`);
  });
  it('cleans redundant ZWNJ', () => {
    expect(normalizePersian(`سلام${ZWNJ}${ZWNJ}دنیا`, { zwnj: false })).toBe(`سلام${ZWNJ}دنیا`);
    expect(normalizePersian(`${ZWNJ}سلام ${ZWNJ}دنیا${ZWNJ}`)).toBe('سلام دنیا');
  });
  it('handles digit options', () => {
    expect(normalizePersian('قیمت ٥٠ و 20', { digits: 'persian' })).toBe('قیمت ۵۰ و ۲۰');
    expect(normalizePersian('قیمت ۵۰', { digits: 'english' })).toBe('قیمت 50');
    expect(normalizePersian('٥٠')).toBe('۵۰');
  });
  it('is idempotent', () => {
    const once = normalizePersian('می روم به کتابخانه ها');
    expect(normalizePersian(once)).toBe(once);
  });
  it('searchKey ignores ZWNJ, digits script and Arabic letters', () => {
    expect(searchKey('کتاب‌ها ۲۰')).toBe(searchKey('كتاب ها 20'));
  });
});

describe('direction', () => {
  it('detects Persian and direction', () => {
    expect(containsPersian('hello')).toBe(false);
    expect(containsPersian('سلام')).toBe(true);
    expect(detectDirection('  123 سلام hello')).toBe('rtl');
    expect(detectDirection('Hello سلام')).toBe('ltr');
    expect(detectDirection('123')).toBe('rtl');
  });
  it('ordinals', () => {
    expect(persianOrdinal(1)).toBe('اول');
    expect(persianOrdinal(12)).toBe(`۱۲${ZWNJ}ام`);
  });
});
