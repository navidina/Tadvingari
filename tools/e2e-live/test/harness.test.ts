import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { productPageHtml, verifyTadvSignature } from '../src/fixtures';
import { remapTime, trimDoc, unmapTime } from '../src/flow';
import { silenceSeconds, speechLikeExpr, TEST_CLIP_SECONDS, VOICED_SEGMENTS } from '../src/media';

describe('webhook signature verification', () => {
  const secret = 'whsec_test';
  const body = '{"type":"render.succeeded","data":{"id":"r1"}}';
  const sign = (t: number, b = body, s = secret) => `t=${t},v1=${createHmac('sha256', s).update(`${t}.${b}`).digest('hex')}`;

  it('accepts a fresh signature over the exact body', () => {
    const now = 1_800_000_000;
    expect(verifyTadvSignature(secret, sign(now), body, { nowSec: now })).toBe(true);
  });

  it('rejects a wrong secret, a changed body, a stale timestamp and junk headers', () => {
    const now = 1_800_000_000;
    expect(verifyTadvSignature('whsec_other', sign(now), body, { nowSec: now })).toBe(false);
    expect(verifyTadvSignature(secret, sign(now), `${body} `, { nowSec: now })).toBe(false);
    expect(verifyTadvSignature(secret, sign(now - 3600), body, { nowSec: now })).toBe(false);
    expect(verifyTadvSignature(secret, undefined, body, { nowSec: now })).toBe(false);
    expect(verifyTadvSignature(secret, 'v1=abc', body, { nowSec: now })).toBe(false);
  });
});

describe('cut timeline mapping', () => {
  const cuts = [
    { start: 0, end: 0.5 },
    { start: 5, end: 7 },
  ];

  it('maps uncut → output time and back', () => {
    expect(remapTime(1, cuts)).toBeCloseTo(0.5);
    expect(remapTime(8, cuts)).toBeCloseTo(5.5);
    expect(remapTime(6, cuts)).toBeNull();
    expect(unmapTime(0.5, cuts)).toBeCloseTo(1);
    expect(unmapTime(5.5, cuts)).toBeCloseTo(8);
  });

  it('trims a document to its first seconds', () => {
    const doc = {
      duration: 50,
      cuts: [...cuts, { start: 20, end: 22 }],
      tracks: [{ id: 't', kind: 'video', clips: [{ id: 'c', kind: 'video', start: 0, duration: 50 }, { id: 'd', kind: 'video', start: 30, duration: 5 }] }],
      captions: { segments: [{ id: 's1', start: 1, end: 3, words: [] }, { id: 's2', start: 9, end: 12, words: [] }] },
    };
    const short = trimDoc(doc, 10);
    expect(short.duration).toBe(10);
    expect(short.cuts).toEqual(cuts);
    expect(short.tracks[0].clips).toEqual([{ id: 'c', kind: 'video', start: 0, duration: 10 }]);
    expect(short.captions.segments.map((s: { id: string }) => s.id)).toEqual(['s1']);
    expect(doc.duration).toBe(50);
  });
});

describe('test media', () => {
  it('has > 1 s of silence between every voiced segment', () => {
    for (let i = 1; i < VOICED_SEGMENTS.length; i++) expect(VOICED_SEGMENTS[i]![0] - VOICED_SEGMENTS[i - 1]![1]).toBeGreaterThan(1);
    expect(VOICED_SEGMENTS.at(-1)![1]).toBeLessThan(TEST_CLIP_SECONDS);
    expect(silenceSeconds(VOICED_SEGMENTS, TEST_CLIP_SECONDS)).toBeCloseTo(14.4, 1);
  });

  it('gates the speech-like expression to the voiced segments', () => {
    const expr = speechLikeExpr([[1, 2]]);
    expect(expr).toContain('between(t,1,2)');
    expect(expr).toMatch(/sin\(2\*PI\*4\.5\*t\)/);
  });

  it('product page carries OpenGraph and JSON-LD product data', () => {
    const html = productPageHtml('http://127.0.0.1:1');
    expect(html).toContain('property="og:image" content="http://127.0.0.1:1/product.png"');
    const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]!);
    expect(ld['@type']).toBe('Product');
    expect(ld.offers.price).toBe('1850000');
  });
});
