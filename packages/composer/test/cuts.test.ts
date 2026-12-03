import { describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_STYLE, DEFAULT_TRANSFORM, emptyProjectDoc, type ProjectDoc, type VideoClip } from '@tadvingari/shared';
import { applyCutsToDoc, keepRanges, normalizeCuts, remapCaptionSegments, remapTime, totalCutDuration } from '../src/index';

function videoDoc(): ProjectDoc {
  const doc = emptyProjectDoc('9:16');
  doc.duration = 10;
  doc.tracks = [
    {
      id: 'v',
      kind: 'video',
      clips: [
        {
          id: 'main',
          kind: 'video',
          assetId: 'a',
          start: 0,
          duration: 10,
          mediaStart: 0,
          speed: 1,
          volume: 1,
          fit: 'cover',
          transform: { ...DEFAULT_TRANSFORM },
          transitionIn: { type: 'fade', duration: 0.3 },
          transitionOut: { type: 'fade', duration: 0.3 },
        },
      ],
    },
  ];
  doc.cuts = [
    { start: 3, end: 5 },
    { start: 7, end: 8 },
  ];
  return doc;
}

describe('normalizeCuts / remapTime / keepRanges', () => {
  it('sorts, merges and drops empty ranges', () => {
    expect(
      normalizeCuts([
        { start: 5, end: 6 },
        { start: 1, end: 2 },
        { start: 1.5, end: 3 },
        { start: 4, end: 4 },
        { start: -1, end: 0.5 },
        { start: 3, end: 3.5 },
      ]),
    ).toEqual([
      { start: 0, end: 0.5 },
      { start: 1, end: 3.5 },
      { start: 5, end: 6 },
    ]);
    expect(normalizeCuts(undefined)).toEqual([]);
  });

  it('remaps times before, inside and after removed ranges', () => {
    const cuts = [
      { start: 3, end: 5 },
      { start: 7, end: 8 },
    ];
    expect(remapTime(0, cuts)).toBe(0);
    expect(remapTime(2.5, cuts)).toBe(2.5);
    expect(remapTime(3, cuts)).toBe(3);
    expect(remapTime(4, cuts)).toBe(3); // inside a cut → the cut point
    expect(remapTime(5, cuts)).toBe(3);
    expect(remapTime(6, cuts)).toBe(4);
    expect(remapTime(7.5, cuts)).toBe(5);
    expect(remapTime(10, cuts)).toBe(7);
    expect(totalCutDuration(cuts, 10)).toBe(3);
    expect(totalCutDuration(cuts, 4)).toBe(1);
  });

  it('computes kept ranges inside a window', () => {
    const cuts = [
      { start: 3, end: 5 },
      { start: 7, end: 8 },
    ];
    expect(keepRanges(0, 10, cuts)).toEqual([
      { start: 0, end: 3 },
      { start: 5, end: 7 },
      { start: 8, end: 10 },
    ]);
    expect(keepRanges(4, 7.5, cuts)).toEqual([{ start: 5, end: 7 }]);
    expect(keepRanges(3.2, 4.8, cuts)).toEqual([]);
  });
});

describe('applyCutsToDoc', () => {
  it('splits a video clip into sub-clips that skip the removed media', () => {
    const out = applyCutsToDoc(videoDoc());
    expect(out.cuts).toBeUndefined();
    expect(out.duration).toBe(7);
    const clips = out.tracks[0]!.clips as VideoClip[];
    expect(clips.map((c) => [c.id, c.start, c.duration, c.mediaStart])).toEqual([
      ['main~1', 0, 3, 0],
      ['main~2', 3, 2, 5],
      ['main~3', 5, 2, 8],
    ]);
    // Outer edges keep their transitions; internal cut points are hard cuts.
    expect(clips[0]!.transitionIn?.type).toBe('fade');
    expect(clips[0]!.transitionOut).toBeUndefined();
    expect(clips[1]!.transitionIn).toBeUndefined();
    expect(clips[1]!.transitionOut).toBeUndefined();
    expect(clips[2]!.transitionOut?.type).toBe('fade');
  });

  it('accounts for speed and a non-zero mediaStart', () => {
    const doc = videoDoc();
    const v = doc.tracks[0]!.clips[0] as VideoClip;
    v.speed = 2;
    v.mediaStart = 10;
    const clips = applyCutsToDoc(doc).tracks[0]!.clips as VideoClip[];
    expect(clips.map((c) => c.mediaStart)).toEqual([10, 20, 26]);
  });

  it('shifts later clips and shrinks/removes non-media clips', () => {
    const doc = videoDoc();
    doc.tracks.push({
      id: 't',
      kind: 'text',
      clips: [
        { id: 'inside', kind: 'text', text: 'x', style: { ...DEFAULT_TEXT_STYLE }, animation: 'none', start: 3.2, duration: 1, transform: { ...DEFAULT_TRANSFORM } },
        { id: 'across', kind: 'text', text: 'y', style: { ...DEFAULT_TEXT_STYLE }, animation: 'none', start: 2, duration: 4, transform: { ...DEFAULT_TRANSFORM } },
        { id: 'late', kind: 'text', text: 'z', style: { ...DEFAULT_TEXT_STYLE }, animation: 'none', start: 9, duration: 1, transform: { ...DEFAULT_TRANSFORM } },
      ],
    });
    const out = applyCutsToDoc(doc);
    const texts = out.tracks[1]!.clips;
    expect(texts.map((c) => [c.id, c.start, c.duration])).toEqual([
      ['across', 2, 2],
      ['late', 6, 1],
    ]);
  });

  it('remaps caption words and drops words removed by a cut', () => {
    const segs = remapCaptionSegments(
      [
        {
          id: 's1',
          start: 2,
          end: 6,
          words: [
            { text: 'یک', start: 2, end: 2.8 },
            { text: 'حذف', start: 3.2, end: 4.5 },
            { text: 'دو', start: 5.2, end: 6 },
          ],
        },
        { id: 's2', start: 7.1, end: 7.9, words: [{ text: 'رفته', start: 7.1, end: 7.9 }] },
        { id: 's3', start: 8.5, end: 9, words: [{ text: 'سه', start: 8.5, end: 9 }] },
      ],
      [
        { start: 3, end: 5 },
        { start: 7, end: 8 },
      ],
    );
    expect(segs).toEqual([
      {
        id: 's1',
        start: 2,
        end: 4,
        words: [
          { text: 'یک', start: 2, end: 2.8 },
          { text: 'دو', start: 3.2, end: 4 },
        ],
      },
      { id: 's3', start: 5.5, end: 6, words: [{ text: 'سه', start: 5.5, end: 6 }] },
    ]);
  });

  it('does not mutate its input and is a deep copy without cuts', () => {
    const doc = videoDoc();
    const before = JSON.stringify(doc);
    applyCutsToDoc(doc);
    expect(JSON.stringify(doc)).toBe(before);
    delete doc.cuts;
    const copy = applyCutsToDoc(doc);
    expect(copy).toEqual(doc);
    (copy.tracks[0]!.clips[0] as VideoClip).transform.x = 1;
    expect((doc.tracks[0]!.clips[0] as VideoClip).transform.x).toBe(50);
  });

  it('splits audio clips and resets internal fades', () => {
    const doc = videoDoc();
    doc.tracks = [
      {
        id: 'a',
        kind: 'audio',
        clips: [{ id: 'vo', kind: 'audio', assetId: 'x', start: 0, duration: 10, mediaStart: 0, speed: 1, volume: 1, fadeIn: 0.5, fadeOut: 1 }],
      },
    ];
    const clips = applyCutsToDoc(doc).tracks[0]!.clips;
    expect(clips).toHaveLength(3);
    expect(clips.map((c) => (c.kind === 'audio' ? [c.fadeIn, c.fadeOut] : null))).toEqual([
      [0.5, 0],
      [0, 0],
      [0, 1],
    ]);
  });

  it('plays an ignoreCuts voice-over whole from its remapped start (cuts do not chop it)', () => {
    const doc = videoDoc();
    doc.tracks.push({
      id: 'vo-track',
      kind: 'audio',
      clips: [
        { id: 'vo', kind: 'audio', assetId: 'voice', start: 0, duration: 6, mediaStart: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0.1, ignoreCuts: true },
        { id: 'vo2', kind: 'audio', assetId: 'voice2', start: 7.5, duration: 1, mediaStart: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, ignoreCuts: true },
      ],
    });
    const out = applyCutsToDoc(doc);
    const vo = out.tracks[1]!.clips;
    expect(vo).toHaveLength(2);
    expect(vo[0]).toMatchObject({ id: 'vo', start: 0, duration: 6, mediaStart: 0, fadeOut: 0.1 });
    // A start inside a removed range moves to where the range was removed.
    expect(vo[1]).toMatchObject({ id: 'vo2', start: 5, duration: 1 });
    // The footage itself is still cut.
    expect(out.tracks[0]!.clips).toHaveLength(3);
  });
});
