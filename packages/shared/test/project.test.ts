import { describe, expect, it } from 'vitest';
import {
  aspectSize,
  collectAssetIds,
  computeContentDuration,
  createId,
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  defaultParams,
  emptyProjectDoc,
  isUuid,
  projectDocSchema,
  templateMetaSchema,
  type ProjectDoc,
  type TemplateMeta,
} from '../src/index';

describe('aspectSize', () => {
  it('returns 1080p and 720p sizes', () => {
    expect(aspectSize('9:16', '1080p')).toEqual({ width: 1080, height: 1920 });
    expect(aspectSize('1:1', '1080p')).toEqual({ width: 1080, height: 1080 });
    expect(aspectSize('16:9', '1080p')).toEqual({ width: 1920, height: 1080 });
    expect(aspectSize('9:16', '720p')).toEqual({ width: 720, height: 1280 });
    expect(aspectSize('1:1', '720p')).toEqual({ width: 720, height: 720 });
    expect(aspectSize('16:9', '720p')).toEqual({ width: 1280, height: 720 });
    expect(aspectSize('9:16')).toEqual({ width: 1080, height: 1920 });
  });
});

function sampleDoc(): ProjectDoc {
  const doc = emptyProjectDoc('9:16');
  doc.tracks.push(
    {
      id: 'v1',
      kind: 'video',
      clips: [
        { id: 'c1', kind: 'video', assetId: 'a-video', start: 0, duration: 10, mediaStart: 2, speed: 1, volume: 1, fit: 'cover', transform: { ...DEFAULT_TRANSFORM } },
        { id: 'c2', kind: 'image', assetId: 'a-image', start: 10, duration: 3, fit: 'contain', transform: { ...DEFAULT_TRANSFORM }, kenBurns: true, transitionIn: { type: 'fade', duration: 0.5 } },
      ],
    },
    { id: 'a1', kind: 'audio', clips: [{ id: 'c3', kind: 'audio', assetId: 'a-music', start: 0, duration: 13, mediaStart: 0, speed: 1, volume: 0.4, fadeIn: 1, fadeOut: 2 }] },
    { id: 't1', kind: 'text', clips: [{ id: 'c4', kind: 'text', text: 'سلام دنیا', start: 1, duration: 3, style: { ...DEFAULT_TEXT_STYLE, fontAssetId: 'a-font' }, animation: 'fade-up', transform: { ...DEFAULT_TRANSFORM } }] },
    { id: 'm1', kind: 'motion', clips: [{ id: 'c5', kind: 'motion', templateId: 'motion.price-tag', start: 5, duration: 4, params: { price: '۴۹۰٬۰۰۰', show: true, size: 2 } }] },
  );
  doc.duration = 13;
  doc.captions = {
    styleId: 'caption.karaoke',
    position: 'bottom',
    fontScale: 1,
    enabled: true,
    segments: [{ id: 's1', start: 0, end: 1.2, words: [{ text: 'سلام', start: 0, end: 0.5, confidence: 0.9 }, { text: 'دوستان', start: 0.5, end: 1.2 }] }],
  };
  doc.cuts = [{ start: 3, end: 3.5 }];
  return doc;
}

describe('projectDocSchema', () => {
  it('accepts the empty doc and a full doc', () => {
    expect(projectDocSchema.parse(emptyProjectDoc('16:9'))).toEqual(emptyProjectDoc('16:9'));
    const doc = sampleDoc();
    expect(projectDocSchema.parse(doc)).toEqual(doc);
  });
  it('rejects invalid documents', () => {
    const bad = sampleDoc();
    (bad as { fps: number }).fps = 25;
    expect(projectDocSchema.safeParse(bad).success).toBe(false);

    const wrongTrack = sampleDoc();
    wrongTrack.tracks[1]!.clips.push(wrongTrack.tracks[2]!.clips[0]!);
    const r = projectDocSchema.safeParse(wrongTrack);
    expect(r.success).toBe(false);

    const badWord = sampleDoc();
    badWord.captions!.segments[0]!.words[0]!.end = -1;
    expect(projectDocSchema.safeParse(badWord).success).toBe(false);

    const badCut = sampleDoc();
    badCut.cuts = [{ start: 4, end: 4 }];
    expect(projectDocSchema.safeParse(badCut).success).toBe(false);
  });
  it('accepts optional captions.params (old docs without it still parse) and validates it', () => {
    const old = sampleDoc();
    expect(projectDocSchema.parse(old).captions!.params).toBeUndefined();
    const doc = sampleDoc();
    doc.captions!.params = { textColor: '#FFEE00', maxWords: 3, uppercase: false };
    expect(projectDocSchema.parse(doc).captions!.params).toEqual({ textColor: '#FFEE00', maxWords: 3, uppercase: false });
    for (const params of [{ 'bad key': 'x' }, { nested: { a: 1 } }, { long: 'x'.repeat(501) }, { n: Number.POSITIVE_INFINITY }, Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`k${i}`, i]))]) {
      const bad = sampleDoc();
      (bad.captions as unknown as { params: unknown }).params = params;
      expect(projectDocSchema.safeParse(bad).success).toBe(false);
    }
  });
  it('helpers', () => {
    const doc = sampleDoc();
    expect(computeContentDuration(doc)).toBe(13);
    expect(collectAssetIds(doc).sort()).toEqual(['a-font', 'a-image', 'a-music', 'a-video']);
  });
});

describe('ids', () => {
  it('creates prefixed ids and validates uuids', () => {
    expect(createId('clip')).toMatch(/^clip_[A-Za-z0-9_-]{12}$/);
    expect(isUuid('5f0c6d3e-8a3b-4e8e-9a4b-1c2d3e4f5a6b')).toBe(true);
    expect(isUuid('nope')).toBe(false);
  });
});

describe('templateMetaSchema', () => {
  const meta: TemplateMeta = {
    id: 'motion.price-tag',
    kind: 'motion',
    category: 'shop',
    nameFa: 'برچسب قیمت',
    descriptionFa: 'نمایش قیمت و تخفیف',
    tags: ['قیمت', 'حراج'],
    premium: false,
    aspects: ['9:16', '1:1'],
    defaultDuration: 4,
    params: [
      { key: 'price', type: 'text', labelFa: 'قیمت', default: '۹۹٬۰۰۰' },
      { key: 'color', type: 'color', labelFa: 'رنگ', default: '#ff3366' },
      { key: 'size', type: 'number', labelFa: 'اندازه', default: 1, min: 0.5, max: 3 },
      { key: 'style', type: 'select', labelFa: 'سبک', default: 'a', options: [{ value: 'a', labelFa: 'الف' }] },
    ],
  };
  it('validates and extracts default params', () => {
    expect(templateMetaSchema.parse(meta)).toEqual(meta);
    expect(defaultParams(meta)).toEqual({ price: '۹۹٬۰۰۰', color: '#ff3366', size: 1, style: 'a' });
    expect(templateMetaSchema.safeParse({ ...meta, id: 'Bad Id' }).success).toBe(false);
    expect(templateMetaSchema.safeParse({ ...meta, aspects: [] }).success).toBe(false);
  });
});
