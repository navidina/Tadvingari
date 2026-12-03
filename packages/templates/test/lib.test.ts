import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CaptionSegment } from '@tadvingari/shared';
import {
  BUILTIN_FONT_FACES,
  BUILTIN_FONT_FAMILIES,
  countLines,
  fontFaceCss,
  fontStack,
  formatPrice,
  frameOf,
  groupCaptionWords,
  groupDirection,
  isLtrWord,
  ParamReader,
  param,
  parseColor,
  parsePrice,
  phasesOf,
  readableOn,
  resolveFontFamily,
  safeColor,
  sampleCaptionSegments,
  seededRandom,
  splitWords,
  wordsToHtml,
} from '../src/lib/index';
import { fontFile } from './harness';

describe('fonts', () => {
  it('every bundled face exists in its npm package', () => {
    for (const f of BUILTIN_FONT_FACES) expect(existsSync(fontFile(f.pkg, f.path)), f.path).toBe(true);
    for (const fam of BUILTIN_FONT_FAMILIES) expect(BUILTIN_FONT_FACES.some((f) => f.family === fam && f.weight === 400)).toBe(true);
  });

  it('builds @font-face rules with local paths only', () => {
    const css = fontFaceCss(['Vazirmatn', 'Shabnam', 'Unknown']);
    expect(css).toContain('src:url("fonts/Vazirmatn-Black.woff2")');
    expect(css).toContain('font-family:"Shabnam"');
    expect(css).not.toContain('Unknown');
    expect(fontFaceCss(['Samim'], (f) => `/static/${f.projectPath}`)).toContain('url("/static/fonts/Samim.woff2")');
  });

  it('resolves and sanitizes font families', () => {
    expect(resolveFontFamily('', 'Sahel')).toBe('Sahel');
    expect(resolveFontFamily('Shabnam', 'Sahel')).toBe('Shabnam');
    expect(resolveFontFamily('a";}x{', null)).toBe('Vazirmatn');
    expect(resolveFontFamily('ایران سنس', null)).toBe('ایران سنس');
    expect(fontStack('Samim')).toBe('"Samim", "Vazirmatn", Tahoma, sans-serif');
    expect(fontStack('Vazirmatn')).toBe('"Vazirmatn", Tahoma, sans-serif');
  });
});

describe('css', () => {
  it('parses and sanitizes colours', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('#00000080')!.a).toBeCloseTo(0.5, 2);
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(parseColor('red; background:url(x)')).toBeNull();
    expect(safeColor('nope', '#FF0000')).toBe('rgba(255, 0, 0, 1)');
    expect(readableOn('#FFD400')).toBe('rgba(17, 17, 17, 1)');
    expect(readableOn('#7C3AED')).toBe('rgba(255, 255, 255, 1)');
  });
});

describe('text', () => {
  it('splits on spaces but keeps ZWNJ inside words', () => {
    expect(splitWords('می‌خواهیم  کتاب‌ها را‏ ببینیم')).toEqual(['می‌خواهیم', 'کتاب‌ها', 'را', 'ببینیم']);
    expect(isLtrWord('Reels')).toBe(true);
    expect(isLtrWord('۱۴۰۵')).toBe(false);
    expect(isLtrWord('سلام')).toBe(false);
  });

  it('wraps LTR runs and escapes words', () => {
    const html = wordsToHtml(['سلام', 'Hello', 'World', '<ب>'], { wordClass: 'w', ltrClass: 'l' });
    expect(html).toBe('<span class="w">سلام</span> <span class="l" dir="ltr"><span class="w">Hello</span> <span class="w">World</span></span> <span class="w">&lt;ب&gt;</span>');
  });

  it('keeps Latin numbers that follow an English word in its LTR run', () => {
    const html = wordsToHtml(['قیمت', 'iPhone', '15', 'Pro', 'فقط', '20', 'تا'], { wordClass: 'w', ltrClass: 'l' });
    expect(html).toBe(
      '<span class="w">قیمت</span> <span class="l" dir="ltr"><span class="w">iPhone</span> <span class="w">15</span> <span class="w">Pro</span></span> <span class="w">فقط</span> <span class="w">20</span> <span class="w">تا</span>',
    );
  });

  it('keeps the percent sign of Persian-digit percentages where running text puts it', () => {
    const html = wordsToHtml(['تا', '۲۰٪', 'تخفیف', '۱۴۰۳/۱۲/۲۵', '20%', '۰۹۱۲-۳۴۵'], { wordClass: 'w', ltrClass: 'l' });
    expect(html).toBe(
      '<span class="w">تا</span> <span class="w">\u061c۲۰٪</span> <span class="w">تخفیف</span> <span class="w">۱۴۰۳/۱۲/۲۵</span> <span class="w">20%</span> <span class="w">۰۹۱۲-۳۴۵</span>',
    );
  });

  it('parses and formats prices in Persian digits', () => {
    expect(parsePrice('۱٬۲۵۰٬۰۰۰')).toBe(1250000);
    expect(parsePrice('1,250,000')).toBe(1250000);
    expect(parsePrice('تماس')).toBeNull();
    expect(formatPrice('890000')).toBe('۸۹۰٬۰۰۰');
    expect(formatPrice('حدود 100')).toBe('حدود ۱۰۰');
  });
});

describe('params', () => {
  const defs = [
    param.text('t', 'متن', 'نمونه', { maxLength: 5 }),
    param.number('n', 'عدد', 3, { min: 1, max: 10 }),
    param.boolean('b', 'بله', true),
    param.select('s', 'انتخاب', 'a', [{ value: 'a', labelFa: 'الف' }, { value: 'b', labelFa: 'ب' }]),
    param.color('c', 'رنگ', '#000000'),
  ];
  it('coerces, clamps and falls back to defaults', () => {
    const r = new ParamReader(defs, { t: 'سلام دنیا', n: '۲۵', b: 'false', s: 'zzz', c: '#abc' });
    expect(r.text('t')).toBe('سلام');
    expect(r.number('n')).toBe(10);
    expect(r.boolean('b')).toBe(false);
    expect(r.select('s')).toBe('a');
    expect(r.color('c')).toBe('rgba(170, 187, 204, 1)');
    expect(new ParamReader(defs, {}).text('t')).toBe('نمونه');
    expect(() => r.number('t')).toThrow(/not declared/);
    expect(() => param.select('x', 'x', 'q', [{ value: 'a', labelFa: 'a' }])).toThrow();
  });
});

describe('caption grouping', () => {
  const words = 'یک دو سه چهار پنج شش هفت هشت نه ده یازده دوازده'.split(' ');
  const seg: CaptionSegment = { id: 's', start: 0, end: 6, words: words.map((w, i) => ({ text: w, start: i * 0.5, end: i * 0.5 + 0.4 })) };

  it('respects max words, sorted non-overlapping timing and the clip duration', () => {
    const groups = groupCaptionWords([seg], { maxWords: 4, maxLines: 2, charsPerLine: 30, duration: 5.2 });
    expect(groups.every((g) => g.words.length <= 4)).toBe(true);
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i]!;
      expect(g.end).toBeGreaterThan(g.start);
      expect(g.end).toBeLessThanOrEqual(5.2);
      if (i > 0) expect(g.start).toBeGreaterThanOrEqual(groups[i - 1]!.end);
      for (const w of g.words) {
        expect(w.start).toBeGreaterThanOrEqual(g.start);
        expect(w.next).toBeLessThanOrEqual(g.end);
      }
    }
    // words starting after the clip end are dropped
    expect(groups.flatMap((g) => g.words).length).toBe(11);
  });

  it('breaks on pauses, sentence ends and line capacity', () => {
    const s2: CaptionSegment = {
      id: 'p',
      start: 0,
      end: 5,
      words: [
        { text: 'سلام!', start: 0, end: 0.3 },
        { text: 'خوبی', start: 0.35, end: 0.6 },
        { text: 'امروز', start: 2.5, end: 2.8 },
        { text: 'هوا', start: 2.85, end: 3 },
      ],
    };
    expect(groupCaptionWords([s2], { maxWords: 10, maxLines: 2, charsPerLine: 40, duration: 5 }).map((g) => g.words.length)).toEqual([2, 2]);
    expect(countLines(['کلمه', 'کلمه', 'کلمه'], 9)).toBe(2);
    const narrow = groupCaptionWords([seg], { maxWords: 10, maxLines: 1, charsPerLine: 8, duration: 10 });
    expect(narrow.every((g) => countLines(g.words.map((w) => w.text), 8) <= 1)).toBe(true);
  });

  it('shrinks a group whose single word is wider than a line', () => {
    const long: CaptionSegment = { id: 'x', start: 0, end: 1, words: [{ text: 'خوش‌آمدگویی‌های‌طولانی‌ترین', start: 0, end: 1 }] };
    const [g] = groupCaptionWords([long], { maxWords: 3, maxLines: 2, charsPerLine: 10, duration: 2 });
    expect(g!.fit).toBeLessThan(1);
  });

  it('a group with any Persian word is RTL even when it starts with an English word', () => {
    const mk = (id: string, ws: string[]): CaptionSegment => ({ id, start: 0, end: ws.length, words: ws.map((w, i) => ({ text: w, start: i, end: i + 0.9 })) });
    const dirOf = (ws: string[]) => groupCaptionWords([mk('d', ws)], { maxWords: 10, maxLines: 2, charsPerLine: 60, duration: 10 }).map((g) => g.dir);
    expect(dirOf(['Instagram', 'رو', 'باز', 'کنید'])).toEqual(['rtl']);
    expect(dirOf(['iPhone', '15', 'Pro', 'خریدم'])).toEqual(['rtl']);
    expect(dirOf(['سلام', 'Instagram'])).toEqual(['rtl']);
    expect(dirOf(['Hello', 'world'])).toEqual(['ltr']);
    expect(groupDirection('۱۴۰۵')).toBe('rtl');
    expect(groupDirection('2025 Hello')).toBe('ltr');
  });

  it('sample segments fit the duration', () => {
    const [s] = sampleCaptionSegments(5);
    expect(s!.words.at(-1)!.end).toBeLessThanOrEqual(5);
  });
});

describe('misc', () => {
  it('frames and phases scale with the clip', () => {
    const f = frameOf({ aspect: '9:16', width: 720, height: 1280 });
    expect(f.u).toBeCloseTo(0.667, 2);
    expect(f.safeWidth).toBeLessThan(720);
    const ph = phasesOf(1);
    expect(ph.inDur + ph.outDur).toBeLessThanOrEqual(1);
    expect(ph.outAt + ph.outDur).toBeCloseTo(1, 5);
  });

  it('seeded random is deterministic', () => {
    const a = seededRandom('x');
    const b = seededRandom('x');
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(seededRandom('y')()).not.toBe(seededRandom('x')());
  });
});
