import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { emptyProjectDoc, type ProjectDoc } from '@tadvingari/shared';
import { ALL_TEMPLATES } from '@tadvingari/templates';
import { changeAspect, docFromAsset, fitFor, SAFE_AREAS } from '../src/services/editor/relayout';
import { readHead, sniffBuffer, sniffMatchesKind } from '../src/services/editor/sniff';
import { signStreamToken, verifyStreamToken } from '../src/services/editor/sse';
import { estimateSpeechSeconds } from '../src/services/editor/ai';
import { testVideo } from './editor-helpers';

function ftyp(major: string, ...compat: string[]): Buffer {
  const brands = [major, '\0\0\0\0', ...compat].join('');
  const size = 8 + brands.length;
  const b = Buffer.alloc(size + 16);
  b.writeUInt32BE(size, 0);
  b.write('ftyp', 4, 'latin1');
  b.write(brands, 8, 'latin1');
  return b;
}

describe('sniffBuffer', () => {
  it('detects common media, image and font signatures', () => {
    expect(sniffBuffer(ftyp('isom', 'isom', 'avc1'))).toEqual({ mime: 'video/mp4', family: 'video' });
    expect(sniffBuffer(ftyp('qt  '))).toEqual({ mime: 'video/quicktime', family: 'video' });
    expect(sniffBuffer(ftyp('M4A ', 'M4A ', 'mp42'))?.family).toBe('audio');
    expect(sniffBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))?.mime).toBe('image/png');
    expect(sniffBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]))?.mime).toBe('image/jpeg');
    expect(sniffBuffer(Buffer.from('GIF89a......', 'latin1'))?.mime).toBe('image/gif');
    expect(sniffBuffer(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))?.mime).toBe('image/webp');
    expect(sniffBuffer(Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'latin1'))?.family).toBe('audio');
    expect(sniffBuffer(Buffer.from('ID3\x04\0\0\0\0\0\0', 'latin1'))?.mime).toBe('audio/mpeg');
    expect(sniffBuffer(Buffer.from('OggS\0\x02', 'latin1'))?.family).toBe('audio');
    expect(sniffBuffer(Buffer.from('wOF2\0\x01\0\0', 'latin1'))?.mime).toBe('font/woff2');
    expect(sniffBuffer(Buffer.from([0x00, 0x01, 0x00, 0x00, 0x00, 0x10]))?.family).toBe('font');
    expect(sniffBuffer(Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>'))?.mime).toBe('image/svg+xml');
    expect(sniffBuffer(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x84, ...Buffer.from('webm')]))?.mime).toBe('video/webm');
    expect(sniffBuffer(Buffer.from('hello world, not media'))).toBeNull();
    expect(sniffBuffer(Buffer.alloc(0))).toBeNull();
  });

  it('identifies a real ffmpeg-encoded mp4', async () => {
    const video = await testVideo(1, 64, 64);
    const head = await readHead(Readable.from([video.subarray(0, 1000), video.subarray(1000)]));
    expect(head.length).toBeLessThanOrEqual(4100);
    expect(sniffBuffer(head)).toEqual({ mime: 'video/mp4', family: 'video' });
  }, 30_000);

  it('matches sniffed families to asset kinds', () => {
    const png = { mime: 'image/png', family: 'image' } as const;
    const gif = { mime: 'image/gif', family: 'image' } as const;
    const mp4 = { mime: 'video/mp4', family: 'video' } as const;
    expect(sniffMatchesKind('video', mp4)).toBe(true);
    expect(sniffMatchesKind('video', png)).toBe(false);
    expect(sniffMatchesKind('audio', mp4)).toBe(true);
    expect(sniffMatchesKind('logo', png)).toBe(true);
    expect(sniffMatchesKind('logo', gif)).toBe(false);
    expect(sniffMatchesKind('font', png)).toBe(false);
  });
});

describe('relayout', () => {
  it('picks cover for close ratios and contain otherwise', () => {
    expect(fitFor('9:16', { width: 1080, height: 1920 })).toBe('cover');
    expect(fitFor('9:16', { width: 1920, height: 1080 })).toBe('contain');
    expect(fitFor('1:1', { width: 1000, height: 1100 })).toBe('cover');
    expect(fitFor('16:9', { width: 1080, height: 1920 })).toBe('contain');
  });

  it('builds a doc from video, image and audio assets', () => {
    const v = docFromAsset('a1', { kind: 'video', width: 1080, height: 1920, durationSec: 12.3456 }, '9:16');
    expect(v.duration).toBe(12.346);
    expect(v.tracks[0]!.clips[0]).toMatchObject({ kind: 'video', assetId: 'a1', fit: 'cover', start: 0 });
    const i = docFromAsset('a2', { kind: 'image', width: 800, height: 800, durationSec: null }, '1:1');
    expect(i.duration).toBe(5);
    expect(i.tracks[0]!.clips[0]).toMatchObject({ kind: 'image', kenBurns: true });
    const a = docFromAsset('a3', { kind: 'audio', width: null, height: null, durationSec: 30 }, '9:16');
    expect(a.tracks[0]!.kind).toBe('audio');
  });

  it('re-lays out overlays into the target safe area and keeps the input untouched', () => {
    const doc = docFromAsset('v', { kind: 'video', width: 1080, height: 1920, durationSec: 10 }, '9:16');
    doc.tracks.push({
      id: 'trk_text',
      kind: 'text',
      clips: [
        { id: 'top', kind: 'text', start: 0, duration: 2, text: 'بالا', animation: 'fade', style: {} as never, transform: { x: 50, y: 12, scale: 1, rotation: 0, opacity: 1 } },
        { id: 'center', kind: 'text', start: 0, duration: 2, text: 'وسط', animation: 'fade', style: {} as never, transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 } },
        { id: 'corner', kind: 'text', start: 0, duration: 2, text: 'گوشه', animation: 'fade', style: {} as never, transform: { x: 92, y: 80, scale: 1, rotation: 0, opacity: 1 } },
      ],
    } as never);
    const before = JSON.stringify(doc);
    const { doc: wide, warnings } = changeAspect(doc, '16:9', new Map([['v', { width: 1080, height: 1920 }]]));
    expect(JSON.stringify(doc)).toBe(before);
    expect(warnings).toEqual([]);
    expect(wide.aspect).toBe('16:9');
    expect((wide.tracks[0]!.clips[0] as { fit: string }).fit).toBe('contain');
    const texts = wide.tracks[1]!.clips as Array<{ id: string; transform: { x: number; y: number } }>;
    const s = SAFE_AREAS['16:9'];
    expect(texts.find((c) => c.id === 'top')!.transform).toMatchObject({ x: 50, y: s.yMin });
    expect(texts.find((c) => c.id === 'center')!.transform).toMatchObject({ x: 50, y: 50 });
    expect(texts.find((c) => c.id === 'corner')!.transform).toMatchObject({ x: s.xMax, y: s.yMax });
    expect(wide.duration).toBe(doc.duration);
  });

  it('warns about motion templates that do not support the new aspect', () => {
    const narrow = ALL_TEMPLATES.find((d) => d.meta.kind !== 'caption' && !d.meta.aspects.includes('16:9'));
    const doc: ProjectDoc = emptyProjectDoc('9:16');
    if (!narrow) return; // every template supports every aspect: nothing to warn about
    doc.tracks.push({ id: 'trk_m', kind: 'motion', clips: [{ id: 'm1', kind: 'motion', start: 0, duration: 3, templateId: narrow.meta.id, params: {} }] } as never);
    const { warnings } = changeAspect(doc, '16:9');
    expect(warnings).toEqual([expect.objectContaining({ clipId: 'm1', code: 'TEMPLATE_ASPECT_UNSUPPORTED', templateId: narrow.meta.id })]);
    expect(warnings[0]!.messageFa).toContain(narrow.meta.nameFa);
  });
});

describe('misc helpers', () => {
  it('signs job-scoped stream tokens', () => {
    const now = Date.UTC(2026, 0, 1);
    const { token } = signStreamToken('secret', 'job-1', 'user-1', now);
    expect(verifyStreamToken('secret', 'job-1', token, now + 1000)).toBe('user-1');
    expect(verifyStreamToken('secret', 'job-2', token, now + 1000)).toBeNull();
    expect(verifyStreamToken('other', 'job-1', token, now + 1000)).toBeNull();
    expect(verifyStreamToken('secret', 'job-1', token, now + 24 * 3600_000)).toBeNull();
    expect(verifyStreamToken('secret', 'job-1', `${token}x`, now)).toBeNull();
  });

  it('estimates spoken length of Persian text', () => {
    expect(estimateSpeechSeconds('سلام')).toBe(1);
    const words = Array.from({ length: 23 }, () => 'کلمه').join(' ');
    expect(estimateSpeechSeconds(words)).toBe(10);
    expect(estimateSpeechSeconds(words, 2)).toBe(5);
  });
});
