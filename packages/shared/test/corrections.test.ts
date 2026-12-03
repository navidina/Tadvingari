import { describe, expect, it } from 'vitest';
import { DEFAULT_TRANSFORM, emptyProjectDoc, extractCaptionCorrections, normalizeCaptionText, wordEditDistance, type CaptionSegment, type ProjectDoc } from '../src/index';

const ASSET = '00000000-0000-4000-8000-000000000001';

function seg(id: string, words: [string, number, number][]): CaptionSegment {
  return { id, start: words[0]![1], end: words.at(-1)![2], words: words.map(([text, start, end]) => ({ text, start, end })) };
}

/** Transcript in media time: three segments of a 12 s file. */
const TRANSCRIPT: CaptionSegment[] = [
  seg('s1', [['سلام', 0.2, 0.6], ['دوستان', 0.7, 1.2]]),
  seg('s2', [['امروز', 4.1, 4.5], ['تخفیف', 4.6, 5.0], ['داریم', 5.1, 5.5]]),
  seg('s3', [['خداحافظ', 10.2, 10.9]]),
];

/** The asset plays from media 0 s at timeline 2 s for 9 s (media 0–9): s3 (media 10.2) is trimmed. */
function docWith(captions: CaptionSegment[]): ProjectDoc {
  const doc = emptyProjectDoc('9:16');
  doc.tracks = [
    {
      id: 'v',
      kind: 'video',
      clips: [{ id: 'c1', kind: 'video', assetId: ASSET, start: 2, duration: 9, mediaStart: 0, speed: 1, volume: 1, fit: 'cover', transform: { ...DEFAULT_TRANSFORM } }],
    },
  ];
  doc.duration = 11;
  doc.captions = { styleId: 'caption.classic', position: 'bottom', fontScale: 1, enabled: true, segments: captions };
  return doc;
}

describe('extractCaptionCorrections', () => {
  it('returns the edited segments in media time and skips unchanged, trimmed and deleted ones', () => {
    const doc = docWith([
      // s1 unchanged (shifted by +2 s on the timeline)
      seg('c1', [['سلام', 2.2, 2.6], ['دوستان', 2.7, 3.2]]),
      // s2: one word fixed, one inserted
      seg('c2', [['امروز', 6.1, 6.5], ['تخفیف', 6.6, 6.8], ['ویژه', 6.8, 7.0], ['نداریم', 7.1, 7.5]]),
    ]);
    const r = extractCaptionCorrections(doc, ASSET, TRANSCRIPT);
    expect(r.comparedSegments).toBe(2);
    expect(r.comparedWords).toBe(5);
    expect(r.corrections).toEqual([{ segmentId: 's2', start: 4.1, end: 5.5, original: 'امروز تخفیف داریم', corrected: 'امروز تخفیف ویژه نداریم', editedWords: 2 }]);
    expect(r.editedWords).toBe(2);
  });

  it('accounts for clip speed and media offset', () => {
    const doc = docWith([seg('c', [['سلام', 1.1, 1.3], ['رفقا', 1.35, 1.6]])]);
    const clip = doc.tracks[0]!.clips[0]!;
    if (clip.kind !== 'video') throw new Error('video clip expected');
    // media 0–9 at 2× speed from timeline 1 s → media t maps to 1 + t/2.
    Object.assign(clip, { start: 1, duration: 4.5, speed: 2 });
    const r = extractCaptionCorrections(doc, ASSET, [TRANSCRIPT[0]!]);
    expect(r.corrections.map((c) => [c.original, c.corrected])).toEqual([['سلام دوستان', 'سلام رفقا']]);
  });

  it('is empty without captions or when the asset is not on the timeline', () => {
    expect(extractCaptionCorrections(docWith([]), ASSET, TRANSCRIPT).corrections).toEqual([]);
    const other = extractCaptionCorrections(docWith([seg('c', [['چیز', 2.2, 2.6]])]), '00000000-0000-4000-8000-000000000002', TRANSCRIPT);
    expect(other).toEqual({ corrections: [], comparedSegments: 0, comparedWords: 0, editedWords: 0 });
  });

  it('ignores Arabic letter variants and spacing differences', () => {
    const doc = docWith([seg('c1', [['سلام ', 2.2, 2.6], ['دوستان', 2.7, 3.2]])]);
    const transcript = [seg('s1', [['سلام', 0.2, 0.6], ['دوستان', 0.7, 1.2]])];
    expect(extractCaptionCorrections(doc, ASSET, transcript).corrections).toEqual([]);
    expect(normalizeCaptionText('كتاب  ي')).toBe('کتاب ی');
  });
});

describe('wordEditDistance', () => {
  it('counts substitutions, insertions and deletions', () => {
    expect(wordEditDistance([], ['a'])).toBe(1);
    expect(wordEditDistance(['a', 'b', 'c'], ['a', 'x', 'c', 'd'])).toBe(2);
    expect(wordEditDistance(['a', 'b'], [])).toBe(2);
  });
});
