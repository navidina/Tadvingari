import { describe, expect, it } from 'vitest';
import { DEFAULT_TOKEN_PRICING } from '@tadvingari/shared';
import { applyDrafts, isPriceKey, parseDraftNumber, previewPricing } from './pricing-preview';
import { niceMax } from './chart-scale';

describe('pricing preview', () => {
  it('parses Persian numbers with separators', () => {
    expect(parseDraftNumber('۱٬۰۰۰٬۰۰۰')).toBe(1_000_000);
    expect(parseDraftNumber('۲٫۵')).toBe(2.5);
    expect(parseDraftNumber('abc')).toBeNull();
    expect(parseDraftNumber('')).toBeNull();
  });

  it('computes the Rial price per token like the API', () => {
    // 0.01 USD × 1,000,000 × 1.15 × 2.5 = 28,750 Rial
    const p = previewPricing(DEFAULT_TOKEN_PRICING);
    expect(p.pricePerTokenRial).toBe(28_750);
    expect(p.grossMargin).toBeCloseTo(1 - 10_000 / 28_750, 6);
    expect(p.packages.find((x) => x.id === 'starter')!.priceRial).toBe(50 * 28_750);
  });

  it('applies valid drafts and ignores invalid or negative ones', () => {
    const next = applyDrafts(DEFAULT_TOKEN_PRICING, { fx_rate_rial_per_usd: '۱٬۲۰۰٬۰۰۰', margin: 'x', fx_buffer: '-1' });
    expect(next.fxRate).toBe(1_200_000);
    expect(next.margin).toBe(DEFAULT_TOKEN_PRICING.margin);
    expect(next.fxBuffer).toBe(DEFAULT_TOKEN_PRICING.fxBuffer);
    expect(previewPricing(next).pricePerTokenRial).toBe(34_500);
    expect(isPriceKey('margin')).toBe(true);
    expect(isPriceKey('vat_percent')).toBe(false);
  });
});

describe('niceMax', () => {
  it('rounds the axis up to 1/2/2.5/5 × 10^n', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(18)).toBe(20);
    expect(niceMax(230)).toBe(250);
    expect(niceMax(420)).toBe(500);
    expect(niceMax(1000)).toBe(1000);
  });
});
