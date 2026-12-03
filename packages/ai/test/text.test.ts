import { describe, expect, it } from 'vitest';
import { ZWNJ, captionSegmentSchema, type Word } from '@tadvingari/shared';
import {
  autoPunctuateWords,
  distributeWords,
  fixPersianPunctuation,
  groupWordsIntoSegments,
  normalizePersian,
  normalizeTranscriptWords,
  segmentText,
  wordsToText,
  wrapLines,
} from '../src/index';

const w = (text: string, start: number, end: number, confidence?: number): Word => ({ text, start, end, ...(confidence !== undefined ? { confidence } : {}) });

describe('Persian normalization', () => {
  it('re-exports the shared normalizer (Arabic letters, ZWNJ)', () => {
    expect(normalizePersian('كتاب ها مي خواهم')).toBe(`کتاب${ZWNJ}ها می${ZWNJ}خواهم`);
  });

  it('fixes Persian punctuation and leaves Latin text alone', () => {
    expect(fixPersianPunctuation('سلام , خوبی ?')).toBe('سلام، خوبی؟');
    expect(fixPersianPunctuation('قیمت 12,500 تومان;  ارسال رایگان')).toBe('قیمت 12,500 تومان؛ ارسال رایگان');
    expect(fixPersianPunctuation('او گفت "سلام" و رفت')).toBe('او گفت «سلام» و رفت');
    expect(fixPersianPunctuation('واقعا؟؟؟')).toBe('واقعا؟');
    expect(fixPersianPunctuation('hello, world?')).toBe('hello, world?');
  });

  it('normalizes STT words while preserving timings', () => {
    const words = normalizeTranscriptWords([
      w('سلام', 0, 0.4, 0.9),
      w(',', 0.4, 0.45),
      w('مي', 0.5, 0.6, 0.8),
      w('خواهم', 0.6, 1.0, 0.7),
      w('كتاب', 1.1, 1.5),
      w('ها', 1.5, 1.7),
      w('را', 1.8, 2.0),
      w('«', 2.0, 2.0),
      w('بخرم', 2.1, 2.5),
      w('?', 2.5, 2.5),
      w('  ', 2.6, 2.7),
    ]);
    expect(words.map((x) => x.text)).toEqual(['سلام،', `می${ZWNJ}خواهم`, `کتاب${ZWNJ}ها`, 'را', '«بخرم؟']);
    expect(words[1]).toMatchObject({ start: 0.5, end: 1, confidence: 0.7 });
    expect(words[2]).toMatchObject({ start: 1.1, end: 1.7 });
    expect(words[0]!.end).toBe(0.45);
  });

  it('makes timings monotonic and sorted', () => {
    const words = normalizeTranscriptWords([w('دو', 1, 2), w('یک', 0, 1.5), w('سه', 1.8, 1.7)]);
    expect(words.map((x) => x.text)).toEqual(['یک', 'دو', 'سه']);
    for (let i = 1; i < words.length; i++) expect(words[i]!.start).toBeGreaterThanOrEqual(words[i - 1]!.end);
    for (const x of words) expect(x.end).toBeGreaterThanOrEqual(x.start);
  });

  it('auto-punctuates sentences at pauses, with question marks for questions', () => {
    const out = autoPunctuateWords([w('چرا', 0, 0.3), w('دیر', 0.35, 0.6), w('آمدی', 0.65, 1), w('من', 2, 2.2), w('منتظر', 2.25, 2.6), w('بودم', 2.65, 3)]);
    expect(wordsToText(out)).toBe('چرا دیر آمدی؟ من منتظر بودم.');
  });
});

describe('caption segmentation', () => {
  const speech = (texts: string[], start = 0, step = 0.4): Word[] => texts.map((t, i) => w(t, start + i * step, start + i * step + step * 0.8));

  it('wraps lines by characters without splitting words', () => {
    expect(wrapLines(['سلام', 'به', 'همه', 'دوستان', 'عزیز'], 10)).toEqual(['سلام به', 'همه دوستان', 'عزیز']);
  });

  it('breaks on line budget, max duration, pauses and punctuation; ids and timings are valid', () => {
    const words = [
      ...speech(['امروز', 'می‌خواهم', 'دربارهٔ', 'یک', 'موضوع', 'بسیار', 'مهم', 'و', 'کاربردی', 'صحبت', 'کنم.']),
      ...speech(['بعد', 'از', 'مکث'], 10),
    ];
    const segs = groupWordsIntoSegments(words, { maxCharsPerLine: 16, maxLines: 2, maxDurationSec: 3 });
    expect(segs.length).toBeGreaterThanOrEqual(3);
    segs.forEach((s, i) => {
      expect(s.id).toBe(`seg-${i + 1}`);
      expect(captionSegmentSchema.safeParse(s).success).toBe(true);
      expect(wrapLines(s.words.map((x) => x.text), 16).length).toBeLessThanOrEqual(2);
      expect(s.words.at(-1)!.end - s.words[0]!.start).toBeLessThanOrEqual(3 + 1e-9);
    });
    // punctuation closes a caption; the pause starts a new one
    const endIdx = segs.findIndex((s) => segmentText(s).endsWith('کنم.'));
    expect(segs[endIdx + 1]!.words[0]!.text).toBe('بعد');
    // every word survives, in order, with original timings
    const flat = segs.flatMap((s) => s.words);
    expect(flat.map((x) => x.text)).toEqual(words.map((x) => x.text));
    flat.forEach((x, i) => {
      expect(x.start).toBeCloseTo(words[i]!.start, 3);
      expect(x.end).toBeCloseTo(words[i]!.end, 3);
    });
  });

  it('extends very short captions for readability without overlapping the next', () => {
    const segs = groupWordsIntoSegments([w('سلام.', 0, 0.2), w('خوبی؟', 0.5, 1.4)], { minDurationSec: 0.7 });
    expect(segs[0]!.end).toBe(0.5);
    expect(segs[1]!.start).toBe(0.5);
  });

  it('distributes translated words across a time span', () => {
    const words = distributeWords('hello dear friends', 1, 4);
    expect(words).toHaveLength(3);
    expect(words[0]!.start).toBe(1);
    expect(words[2]!.end).toBe(4);
    for (let i = 1; i < words.length; i++) expect(words[i]!.start).toBeCloseTo(words[i - 1]!.end, 3);
    expect(distributeWords('   ', 0, 1)).toEqual([]);
  });
});
