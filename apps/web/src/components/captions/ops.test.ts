import { describe, expect, it } from 'vitest';
import type { CaptionSegment } from '@tadvingari/shared';
import {
  applyWordCorrections,
  editSegmentText,
  editWord,
  findInCaptions,
  mergeWithNext,
  MIN_WORD_SEC,
  normalizeCaptionWords,
  replaceInCaptions,
  retimeWords,
  segmentText,
  setWordTiming,
  shiftAll,
  shiftSegment,
  splitSegment,
  tokenize,
  withCaptions,
} from './ops';
import { emptyProjectDoc } from '@tadvingari/shared';

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

const segs = (): CaptionSegment[] =>
  deepFreeze([
    {
      id: 's1',
      start: 0.5,
      end: 2.1,
      words: [
        { text: 'سلام', start: 0.5, end: 0.9, confidence: 0.9 },
        { text: 'به', start: 1.0, end: 1.2 },
        { text: 'همه', start: 1.3, end: 1.6 },
        { text: 'دوستان', start: 1.7, end: 2.1 },
      ],
    },
    {
      id: 's2',
      start: 3,
      end: 4,
      words: [
        { text: 'امروز', start: 3, end: 3.4 },
        { text: 'میخواهیم', start: 3.5, end: 4 },
      ],
    },
  ]);

describe('tokenize', () => {
  it('splits on whitespace and keeps ZWNJ inside words', () => {
    expect(tokenize('  می‌خواهم   بروم\n خانه ')).toEqual(['می‌خواهم', 'بروم', 'خانه']);
    expect(tokenize('   ')).toEqual([]);
  });
});

describe('retimeWords', () => {
  it('keeps timings of unchanged words when a word is replaced', () => {
    const s = segs()[0]!;
    const out = retimeWords(s.words, ['سلام', 'به', 'همهٔ', 'دوستان'], s);
    expect(out.map((w) => [w.start, w.end])).toEqual(s.words.map((w) => [w.start, w.end]));
    expect(out[2]!.text).toBe('همهٔ');
    expect(out[0]!.confidence).toBe(0.9);
  });

  it('gives inserted words the time of the words they replace', () => {
    const s = segs()[0]!;
    const out = retimeWords(s.words, ['سلام', 'به', 'همهٔ', 'عزیزان', 'دوستان'], s);
    expect(out).toHaveLength(5);
    expect(out[0]).toMatchObject({ start: 0.5, end: 0.9 });
    expect(out[4]).toMatchObject({ text: 'دوستان', start: 1.7, end: 2.1 });
    expect(out[2]!.start).toBeGreaterThanOrEqual(1.2);
    expect(out[3]!.end).toBeLessThanOrEqual(1.7);
    for (let i = 1; i < out.length; i++) expect(out[i]!.start).toBeGreaterThanOrEqual(out[i - 1]!.end - 1e-9);
  });

  it('borrows time from a neighbour when inserting between touching words', () => {
    const words = [
      { text: 'الف', start: 0, end: 0.5 },
      { text: 'ب', start: 0.5, end: 1 },
    ];
    const out = retimeWords(words, ['الف', 'جدید', 'ب'], { start: 0, end: 1 });
    expect(out).toHaveLength(3);
    for (const w of out) expect(w.end - w.start).toBeGreaterThanOrEqual(MIN_WORD_SEC - 1e-9);
    expect(out[0]!.start).toBe(0);
    expect(out[2]!.end).toBe(1);
  });

  it('distributes words over the bounds when there were none', () => {
    const out = retimeWords([], ['یک', 'دو'], { start: 1, end: 2 });
    expect(out[0]!.start).toBe(1);
    expect(out[1]!.end).toBe(2);
  });
});

describe('segment edits', () => {
  it('edits a segment text, keeping the others intact', () => {
    const before = segs();
    const out = editSegmentText(before, 's1', 'سلام به همهٔ دوستان');
    expect(segmentText(out[0]!)).toBe('سلام به همهٔ دوستان');
    expect(out[1]).toBe(before[1]);
    expect(editSegmentText(before, 's1', '  ')).toHaveLength(1);
  });

  it('fixes and splits a single word', () => {
    const out = editWord(segs(), 's2', 1, 'می‌خواهیم');
    expect(out[1]!.words[1]).toMatchObject({ text: 'می‌خواهیم', start: 3.5, end: 4 });
    const split = editWord(segs(), 's2', 1, 'می خواهیم');
    expect(split[1]!.words.map((w) => w.text)).toEqual(['امروز', 'می', 'خواهیم']);
    expect(split[1]!.words[1]!.start).toBe(3.5);
    expect(split[1]!.words[2]!.end).toBe(4);
    expect(editWord(segs(), 's2', 0, '')[1]!.words).toHaveLength(1);
  });

  it('splits and merges segments', () => {
    const split = splitSegment(segs(), 's1', 2, () => 'new');
    expect(split.map((s) => s.id)).toEqual(['s1', 'new', 's2']);
    expect(split[0]!.words.map((w) => w.text)).toEqual(['سلام', 'به']);
    expect(split[0]).toMatchObject({ start: 0.5, end: 1.2 });
    expect(split[1]).toMatchObject({ start: 1.3, end: 2.1 });
    expect(splitSegment(segs(), 's1', 0)).toEqual(segs());
    const merged = mergeWithNext(split, 's1');
    expect(merged.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(segmentText(merged[0]!)).toBe('سلام به همه دوستان');
    expect(mergeWithNext(segs(), 's2')).toEqual(segs());
  });

  it('shifts a segment without overlapping neighbours', () => {
    const later = shiftSegment(segs(), 's1', 0.3);
    expect(later[0]).toMatchObject({ start: 0.8, end: 2.4 });
    expect(later[0]!.words[0]).toMatchObject({ start: 0.8, end: 1.2 });
    const clamped = shiftSegment(segs(), 's1', 5);
    expect(clamped[0]!.end).toBe(3);
    const early = shiftSegment(segs(), 's1', -5);
    expect(early[0]!.start).toBe(0);
  });

  it('shifts all captions, clamped at zero', () => {
    const out = shiftAll(segs(), -1);
    expect(out[0]!.start).toBe(0);
    expect(out[1]!.start).toBe(2.5);
    expect(shiftAll(segs(), 0.25)[1]!.words[1]!.end).toBe(4.25);
  });

  it('sets word timing within neighbours', () => {
    const out = setWordTiming(segs(), 's1', 1, { start: 0.2, end: 5 });
    expect(out[0]!.words[1]).toMatchObject({ start: 0.9, end: 1.3 });
    const short = setWordTiming(segs(), 's1', 0, { start: 0.85, end: 0.86 });
    expect(short[0]!.words[0]!.end - short[0]!.words[0]!.start).toBeCloseTo(MIN_WORD_SEC, 3);
  });
});

describe('search & replace', () => {
  it('matches across Arabic/Persian letter variants and multiple words', () => {
    const data = deepFreeze([{ id: 'a', start: 0, end: 1, words: [{ text: 'كتاب', start: 0, end: 0.5 }, { text: 'خوب', start: 0.5, end: 1 }] }]);
    expect(findInCaptions(data, 'کتاب')).toHaveLength(1);
    expect(findInCaptions(data, 'کتاب   خوب')).toHaveLength(1);
    expect(findInCaptions(data, '')).toHaveLength(0);
  });

  it('replaces and keeps untouched word timings', () => {
    const { segments, count } = replaceInCaptions(segs(), 'همه', 'همهٔ');
    expect(count).toBe(1);
    expect(segmentText(segments[0]!)).toBe('سلام به همهٔ دوستان');
    expect(segments[0]!.words[3]).toMatchObject({ start: 1.7, end: 2.1 });
    expect(replaceInCaptions(segs(), 'ناموجود', 'x').count).toBe(0);
  });

  it('can replace a phrase with fewer words', () => {
    const { segments } = replaceInCaptions(segs(), 'به همه', 'به‌همه');
    expect(segments[0]!.words.map((w) => w.text)).toEqual(['سلام', 'به‌همه', 'دوستان']);
  });
});

describe('spelling helpers', () => {
  it('normalizes Arabic letters without touching timings', () => {
    const data = deepFreeze([{ id: 'a', start: 0, end: 1, words: [{ text: 'كي', start: 0, end: 0.5 }, { text: 'خوب', start: 0.5, end: 1 }] }]);
    const { segments, changed } = normalizeCaptionWords(data);
    expect(changed).toBe(1);
    expect(segments[0]!.words[0]).toEqual({ text: 'کی', start: 0, end: 0.5 });
  });

  it('applies flat-index corrections', () => {
    const { segments, changed } = applyWordCorrections(segs(), [
      { index: 5, text: 'می‌خواهیم' },
      { index: 0, text: 'سلام' },
      { index: 2, text: 'دو کلمه' },
    ]);
    expect(changed).toBe(1);
    expect(segments[1]!.words[1]!.text).toBe('می‌خواهیم');
  });
});

describe('withCaptions', () => {
  it('creates the captions block with defaults', () => {
    const doc = withCaptions(emptyProjectDoc('9:16'), { segments: segs() });
    expect(doc.captions?.styleId).toBe('caption.karaoke');
    expect(doc.captions?.enabled).toBe(true);
    expect(doc.duration).toBe(4);
  });
});
