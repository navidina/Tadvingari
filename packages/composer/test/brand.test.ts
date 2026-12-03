import { describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_STYLE, DEFAULT_TRANSFORM, emptyProjectDoc, type ProjectDoc } from '@tadvingari/shared';
import { BRAND_LOGO_TRACK_ID, brandFontFaces, brandFromKit, buildPreviewDocument, withLogoOverlay } from '../src/index';

describe('brand helpers', () => {
  it('adds a top-most logo track at the kit corner for the whole duration', () => {
    const doc = { ...emptyProjectDoc('9:16'), duration: 8 };
    const out = withLogoOverlay(doc, { assetId: 'logo-1', position: 'top-right' }, 8);
    expect(out.tracks).toHaveLength(1);
    const track = out.tracks.at(-1)!;
    expect(track.id).toBe(BRAND_LOGO_TRACK_ID);
    expect(track.clips[0]).toMatchObject({ kind: 'image', assetId: 'logo-1', start: 0, duration: 8, transform: { x: 88, y: 7, scale: 0.18 } });
    // Deterministic, so repeated preview builds compile identically.
    expect(withLogoOverlay(doc, { assetId: 'logo-1', position: 'top-right' }, 8)).toEqual(out);
  });

  it('leaves the document alone without a logo, a position or a duration', () => {
    const doc = emptyProjectDoc('16:9');
    expect(withLogoOverlay(doc, null, 5)).toBe(doc);
    expect(withLogoOverlay(doc, { assetId: 'l', position: null }, 5)).toBe(doc);
    expect(withLogoOverlay(doc, { assetId: 'l', position: 'middle' }, 5)).toBe(doc);
    expect(withLogoOverlay(doc, { assetId: null, position: 'top-left' }, 5)).toBe(doc);
    expect(withLogoOverlay(doc, { assetId: 'l', position: 'top-left' }, 0)).toBe(doc);
  });

  it('maps a kit to template brand values (built-in fonts only, sane colours)', () => {
    expect(brandFromKit({ colors: ['#112233', 7, 'x'.repeat(65), ''], fonts: { heading: { family: 'Sahel' }, body: { family: 'MyCustomFont' } } }, 'https://cdn/logo.png')).toEqual({
      colors: ['#112233'],
      logoUrl: 'https://cdn/logo.png',
      headingFontFamily: 'Sahel',
      bodyFontFamily: null,
    });
    expect(brandFromKit({})).toEqual({ colors: [], logoUrl: null, headingFontFamily: null, bodyFontFamily: null });
  });

  it('uses uploaded kit fonts (with a font file) and lists them for bundling', () => {
    const kit = { fonts: { heading: { family: 'BrandSans', assetId: 'font-1' }, body: { family: 'Shabnam', assetId: null } } };
    expect(brandFromKit(kit)).toMatchObject({ headingFontFamily: 'BrandSans', bodyFontFamily: 'Shabnam' });
    expect(brandFontFaces(kit)).toEqual([{ family: 'BrandSans', assetId: 'font-1' }]);
    // Same uploaded family for heading and body → bundled once; unsafe names are refused.
    expect(brandFontFaces({ fonts: { heading: { family: 'BrandSans', assetId: 'f' }, body: { family: 'BrandSans', assetId: 'f' } } })).toHaveLength(1);
    expect(brandFromKit({ fonts: { heading: { family: 'x";}<style>', assetId: 'f' } } }).headingFontFamily).toBeNull();
    expect(brandFontFaces({ fonts: { heading: { family: 'x";}', assetId: 'f' } } })).toEqual([]);
  });

  it('bundles the kit font so templates and text clips render with it', () => {
    const kit = { fonts: { heading: { family: 'BrandSans', assetId: 'font-1' }, body: { family: 'BrandSans', assetId: 'font-1' } } };
    const doc: ProjectDoc = { ...emptyProjectDoc('9:16'), duration: 4 };
    doc.tracks = [
      { id: 'm', kind: 'motion', clips: [{ id: 'mc', kind: 'motion', templateId: 'motion.title', start: 0, duration: 3, params: {} }] },
      { id: 't', kind: 'text', clips: [{ id: 'tc', kind: 'text', start: 0, duration: 3, text: 'سلام', animation: 'fade', style: { ...DEFAULT_TEXT_STYLE, fontFamily: 'BrandSans' }, transform: { ...DEFAULT_TRANSFORM } }] },
    ];
    const p = buildPreviewDocument(doc, {
      quality: '720p',
      watermark: false,
      staticBaseUrl: '/hf',
      brand: brandFromKit(kit),
      fonts: brandFontFaces(kit),
      resolveAsset: (id) => ({ kind: 'url', url: `/media/${id}.woff2`, mime: 'font/woff2' }),
    });
    expect(p.html).toMatch(/@font-face\{font-family:"BrandSans";src:url\("\/media\/font-1\.woff2"\) format\("woff2"\)/);
    expect(p.html.match(/@font-face\{font-family:"BrandSans"/g)).toHaveLength(1);
    // The title template and the text clip both use the family (Vazirmatn as fallback).
    expect(p.html).toMatch(/"BrandSans", "Vazirmatn"/);
    expect(p.warnings.filter((w) => w.includes('BrandSans'))).toEqual([]);
  });
});
