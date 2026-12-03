import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { emptyProjectDoc, type ProjectDoc } from '@tadvingari/shared';
import { getTemplate } from '@tadvingari/templates';
import { createMotionClip, sequentialIds } from '@/lib/timeline';
import { buildEditorPreview, missingAssetIds, previewAssetIds } from './build';
import { HF_STATIC_BASE, HYPERFRAMES_VERSION } from './constants';
import { captionAt, docToPreviewTime, isCutAt, previewToDocTime } from './time-map';
import { computePeaks } from './waveform';

function videoDoc(): ProjectDoc {
  const doc = emptyProjectDoc('9:16');
  return {
    ...doc,
    duration: 10,
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [
          {
            id: 'clp_v',
            kind: 'video',
            assetId: 'asset-1',
            start: 0,
            duration: 10,
            mediaStart: 0,
            speed: 1,
            volume: 1,
            fit: 'cover',
            transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 },
          },
        ],
      },
    ],
    captions: {
      styleId: 'caption.karaoke',
      position: 'bottom',
      fontScale: 1,
      enabled: true,
      segments: [{ id: 's1', start: 1, end: 2, words: [{ text: 'سلام', start: 1, end: 1.5 }, { text: 'دنیا', start: 1.5, end: 2 }] }],
    },
  };
}

describe('constants', () => {
  it('pins the same HyperFrames version as the installed player', () => {
    const file = fileURLToPath(new URL('../../../node_modules/@hyperframes/player/package.json', import.meta.url));
    const pkg = JSON.parse(readFileSync(file, 'utf8')) as { version: string };
    expect(pkg.version).toBe(HYPERFRAMES_VERSION);
    expect(HF_STATIC_BASE.startsWith('/')).toBe(true);
  });
});

describe('buildEditorPreview', () => {
  it('loads every dependency from our origin and the given media URL', () => {
    const preview = buildEditorPreview(videoDoc(), { assets: { 'asset-1': { url: 'http://api.local/v1/files/tok', mime: 'video/mp4' } }, watermark: true });
    expect(preview.html).toContain(`${HF_STATIC_BASE}/hyperframe.runtime.iife.js`);
    expect(preview.html).toContain(`${HF_STATIC_BASE}/gsap.min.js`);
    expect(preview.html).toContain('http://api.local/v1/files/tok');
    expect(preview.html).not.toMatch(/cdn\.jsdelivr|unpkg|googleapis/);
    expect(preview.html).toContain('سلام');
    expect(preview.html).toContain('tv-watermark');
    expect([preview.width, preview.height]).toEqual([720, 1280]);
  });

  it('never throws for assets without a URL and reports them as missing', () => {
    expect(previewAssetIds(videoDoc())).toEqual(['asset-1']);
    expect(missingAssetIds(videoDoc(), {})).toEqual(['asset-1']);
    expect(missingAssetIds(videoDoc(), { 'asset-1': { url: 'u', mime: 'video/mp4' } })).toEqual([]);
    const preview = buildEditorPreview(videoDoc(), { assets: {}, watermark: false });
    expect(preview.html).not.toContain('tv-watermark');
  });
});

describe('buildEditorPreview with a brand kit', () => {
  const kit = { colors: ['#ff0055'], fonts: { heading: { family: 'Sahel' }, body: null }, logoAssetId: 'logo-1', logoPosition: 'top-right' as const };
  function titledDoc(): ProjectDoc {
    const doc = videoDoc();
    const clip = createMotionClip(getTemplate('motion.title')!.meta, 1, { newId: sequentialIds() });
    return { ...doc, tracks: [...doc.tracks, { id: 'trk_t', kind: 'motion', clips: [clip] }] };
  }
  const assets = {
    'asset-1': { url: 'http://api.local/v1/files/video', mime: 'video/mp4' },
    'logo-1': { url: 'http://api.local/v1/files/logo.png', mime: 'image/png' },
  };

  it('shows the same logo overlay and brand fonts the render applies (WYSIWYG)', () => {
    const plain = buildEditorPreview(titledDoc(), { assets, watermark: false });
    expect(plain.html).not.toContain('http://api.local/v1/files/logo.png');
    expect(plain.html).not.toContain('Sahel');

    const branded = buildEditorPreview(titledDoc(), { assets, watermark: false, brandKit: kit });
    expect(branded.html).toContain('http://api.local/v1/files/logo.png');
    expect(branded.html).toContain('Sahel');
  });

  it('asks for the logo URL like any other preview asset', () => {
    expect(previewAssetIds(videoDoc(), kit)).toEqual(['asset-1', 'logo-1']);
    expect(missingAssetIds(videoDoc(), { 'asset-1': assets['asset-1'] }, kit)).toEqual(['logo-1']);
    expect(missingAssetIds(videoDoc(), assets, kit)).toEqual([]);
    // A kit without a logo needs nothing extra.
    expect(previewAssetIds(videoDoc(), { ...kit, logoAssetId: null })).toEqual(['asset-1']);
  });
});

describe('time mapping', () => {
  const cuts = [
    { start: 2, end: 3 },
    { start: 5, end: 7 },
  ];
  it('maps uncut ↔ preview time', () => {
    expect(docToPreviewTime(1, cuts)).toBe(1);
    expect(docToPreviewTime(2.5, cuts)).toBe(2);
    expect(docToPreviewTime(4, cuts)).toBe(3);
    expect(docToPreviewTime(8, cuts)).toBe(5);
    expect(previewToDocTime(1, cuts)).toBe(1);
    expect(previewToDocTime(2, cuts)).toBe(3);
    expect(previewToDocTime(3, cuts)).toBe(4);
    expect(previewToDocTime(4.5, cuts)).toBe(7.5);
    for (const t of [0, 1.5, 3.2, 4.9, 7, 9.25]) expect(previewToDocTime(docToPreviewTime(t, cuts), cuts)).toBeCloseTo(t, 3);
    expect(previewToDocTime(3, undefined)).toBe(3);
    expect(isCutAt(2.5, cuts)).toBe(true);
    expect(isCutAt(3, cuts)).toBe(false);
  });

  it('finds the active caption word', () => {
    const segments = videoDoc().captions!.segments;
    expect(captionAt(segments, 0.5)).toBeNull();
    expect(captionAt(segments, 1.2)).toEqual({ segmentIndex: 0, wordIndex: 0 });
    expect(captionAt(segments, 1.7)).toEqual({ segmentIndex: 0, wordIndex: 1 });
    expect(captionAt(segments, 2)).toBeNull();
  });
});

describe('computePeaks', () => {
  it('normalizes peaks per bucket', () => {
    const ch = new Float32Array(1000);
    ch[100] = 0.5;
    ch[900] = -0.25;
    const peaks = computePeaks([ch], 10);
    expect(peaks).toHaveLength(10);
    expect(peaks[1]).toBe(1);
    expect(peaks[9]).toBeCloseTo(0.5, 5);
    expect(peaks[5]).toBe(0);
    expect(computePeaks([], 4)).toEqual([0, 0, 0, 0]);
  });
});
