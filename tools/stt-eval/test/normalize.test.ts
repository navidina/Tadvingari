import { describe, expect, it } from 'vitest';
import { asciiDigits, normalizeForScoring, PERSIAN_FILLERS, tokenize } from '../src/normalize';
import { integerToPersianWords, numberToPersianWords } from '../src/numbers';

describe('normalizeForScoring', () => {
  it('maps Arabic yeh/kaf to Persian', () => {
    expect(normalizeForScoring('كتاب يك')).toBe('کتاب یک');
    expect(normalizeForScoring('مصطفى')).toBe('مصطفی');
  });

  it('unifies ZWNJ, spaced affixes and joined forms under the default join policy', () => {
    const forms = ['می‌خواهیم', 'می خواهیم', 'میخواهیم', 'مي خواهيم'];
    const out = new Set(forms.map((f) => normalizeForScoring(f)));
    expect([...out]).toEqual(['میخواهیم']);
    expect(normalizeForScoring('کتاب‌ها')).toBe(normalizeForScoring('کتاب ها'));
    expect(normalizeForScoring('بزرگ‌ترین')).toBe(normalizeForScoring('بزرگترین'));
  });

  it('supports space and keep ZWNJ policies', () => {
    expect(normalizeForScoring('کتاب‌ها', { zwnj: 'space' })).toBe('کتاب ها');
    expect(normalizeForScoring('کتاب\u200Cها', { zwnj: 'keep' })).toBe('کتاب\u200Cها');
  });

  it('removes punctuation (Persian and Latin), bidi marks, diacritics and kashida', () => {
    expect(normalizeForScoring('«سلام»، دوستان! چطورید؟ (خوبید)…')).toBe('سلام دوستان چطورید خوبید');
    expect(normalizeForScoring('\u200Fسـلام\u200E')).toBe('سلام');
    expect(normalizeForScoring('ک\u0650تاب\u064F')).toBe('کتاب');
  });

  it('folds hamza and heh variants by default', () => {
    expect(normalizeForScoring('آمد')).toBe('امد');
    expect(normalizeForScoring('خانۀ')).toBe('خانه');
    expect(normalizeForScoring('خانهٔ')).toBe('خانه');
    expect(normalizeForScoring('مؤسسه')).toBe('موسسه');
    expect(normalizeForScoring('آمد', { foldHamza: false })).toBe('آمد');
  });

  it('converts Persian/Arabic digits and spells numbers as words', () => {
    expect(asciiDigits('۱۲۳٤٥')).toBe('12345');
    expect(normalizeForScoring('۱۲۰ هزار تومان')).toBe('صد و بیست هزار تومان');
    expect(normalizeForScoring('صد و بیست هزار تومان')).toBe('صد و بیست هزار تومان');
    expect(normalizeForScoring('۱۲٬۰۰۰')).toBe('دوازده هزار');
    expect(normalizeForScoring('۲٫۵ کیلو')).toBe('دو ممیز پنج کیلو');
    expect(normalizeForScoring('120', { numberWords: false })).toBe('120');
  });

  it('lowercases Latin and keeps mixed-script words', () => {
    expect(normalizeForScoring('اپ Instagram را باز کن')).toBe('اپ instagram را باز کن');
  });

  it('drops filler tokens when asked', () => {
    expect(normalizeForScoring('اِم خب اوم بریم', { dropTokens: PERSIAN_FILLERS })).toBe('خب بریم');
  });

  it('is idempotent', () => {
    const samples = ['سلام، دوستان مي خواهيم ۱۲۰ هزار', 'کتاب‌های «جدید» بزرگ تر', 'Hello  WORLD ۳'];
    for (const s of samples) {
      const once = normalizeForScoring(s);
      expect(normalizeForScoring(once)).toBe(once);
    }
  });

  it('tokenizes normalized text', () => {
    expect(tokenize('')).toEqual([]);
    expect(tokenize('یک دو')).toEqual(['یک', 'دو']);
  });
});

describe('Persian number words', () => {
  it.each([
    ['0', 'صفر'],
    ['7', 'هفت'],
    ['13', 'سیزده'],
    ['20', 'بیست'],
    ['45', 'چهل و پنج'],
    ['100', 'صد'],
    ['205', 'دویست و پنج'],
    ['1000', 'هزار'],
    ['1405', 'هزار و چهارصد و پنج'],
    ['2000', 'دو هزار'],
    ['120000', 'صد و بیست هزار'],
    ['1000000', 'یک میلیون'],
    ['2500000', 'دو میلیون و پانصد هزار'],
    ['1000000000', 'یک میلیارد'],
  ])('%s → %s', (n, words) => {
    expect(integerToPersianWords(n)).toBe(words);
  });

  it('reads phone-like numbers digit by digit', () => {
    expect(numberToPersianWords('0912')).toBe('صفر نه یک دو');
  });

  it('spells decimals and rejects garbage', () => {
    expect(numberToPersianWords('3.25')).toBe('سه ممیز بیست و پنج');
    expect(() => numberToPersianWords('abc')).toThrow();
  });
});
