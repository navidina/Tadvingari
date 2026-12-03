import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TOKEN_PACKAGES,
  DEFAULT_TOKEN_PRICING,
  estimateTokens,
  grossMargin,
  isFreeOp,
  OP_COSTS,
  opCostOverridesSchema,
  packagePriceRial,
  PLANS,
  planAtLeast,
  priceTokenRial,
  startedMinutes,
  TARGET_AI_GROSS_MARGIN,
  TOKEN_OPS,
} from '../src/index';

describe('estimateTokens', () => {
  it('matches the ARCHITECTURE cost table', () => {
    expect(estimateTokens('render', { seconds: 600 })).toBe(0);
    expect(estimateTokens('transcribe', { seconds: 60 })).toBe(1);
    expect(estimateTokens('transcribe', { seconds: 61 })).toBe(2);
    expect(estimateTokens('silence_cut', { seconds: 179 })).toBe(3);
    expect(estimateTokens('tts', { seconds: 30 })).toBe(3);
    expect(estimateTokens('director')).toBe(5);
    expect(estimateTokens('text_to_video', { seconds: 45 })).toBe(5 + 3 + 1);
    expect(estimateTokens('text_to_video', { seconds: 90 })).toBe(5 + 6 + 2);
    expect(estimateTokens('long_to_shorts', { seconds: 30 * 60 })).toBe(60);
    expect(estimateTokens('translate', { seconds: 120 })).toBe(2);
    expect(estimateTokens('dub', { seconds: 150 })).toBe(12);
    expect(estimateTokens('image_gen', { count: 3 })).toBe(12);
    expect(estimateTokens('bg_remove')).toBe(1);
    expect(estimateTokens('cover', { count: 2 })).toBe(8);
    expect(estimateTokens('video_gen', { seconds: 5 })).toBe(40);
    expect(estimateTokens('video_gen', { seconds: 10 })).toBe(80);
    expect(estimateTokens('video_gen', { seconds: 6 })).toBe(80);
  });
  it('charges at least one unit for per-minute ops', () => {
    expect(estimateTokens('transcribe', { seconds: 0 })).toBe(1);
    expect(estimateTokens('transcribe')).toBe(1);
    expect(estimateTokens('video_gen')).toBe(40);
  });
  it('applies DB overrides', () => {
    expect(estimateTokens('transcribe', { seconds: 120 }, { transcribe: 2 })).toBe(4);
    expect(estimateTokens('text_to_video', { seconds: 60 }, { tts: 5 })).toBe(5 + 5 + 1);
    expect(opCostOverridesSchema.parse({ tts: 4 })).toEqual({ tts: 4 });
    expect(opCostOverridesSchema.safeParse({ tts: -1 }).success).toBe(false);
  });
  it('every op has a cost entry and only render is free', () => {
    for (const op of TOKEN_OPS) expect(OP_COSTS[op]).toBeDefined();
    expect(TOKEN_OPS.filter(isFreeOp)).toEqual(['render']);
    expect(OP_COSTS.video_gen.requiresConfirmation).toBe(true);
  });
  it('startedMinutes', () => {
    expect(startedMinutes(0)).toBe(0);
    expect(startedMinutes(0.1)).toBe(1);
    expect(startedMinutes(120)).toBe(2);
    expect(startedMinutes(120.0000000001)).toBe(2);
  });
});

describe('pricing', () => {
  it('priceTokenRial follows the formula and rounds up to whole Toman', () => {
    expect(priceTokenRial({ costUsdPerToken: 0.01, fxRate: 1_000_000, fxBuffer: 0.15, margin: 2.5 })).toBe(28_750);
    expect(priceTokenRial({ costUsdPerToken: 0.0101, fxRate: 1_000_000, fxBuffer: 0, margin: 1 })).toBe(10_100);
    expect(priceTokenRial({ costUsdPerToken: 0.01001, fxRate: 1_000_000, fxBuffer: 0, margin: 1 })).toBe(10_010);
    expect(priceTokenRial({ costUsdPerToken: 0.010001, fxRate: 1_000_000, fxBuffer: 0, margin: 1 })).toBe(10_010);
  });
  it('default pricing meets the 60% gross margin target', () => {
    const price = priceTokenRial(DEFAULT_TOKEN_PRICING);
    expect(grossMargin(price, DEFAULT_TOKEN_PRICING.costUsdPerToken, DEFAULT_TOKEN_PRICING.fxRate)).toBeGreaterThanOrEqual(
      TARGET_AI_GROSS_MARGIN,
    );
  });
  it('packages apply volume discount', () => {
    expect(packagePriceRial({ tokens: 100, discountPercent: 10 }, 28_750)).toBe(2_587_500);
    const ids = DEFAULT_TOKEN_PACKAGES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    const discounts = DEFAULT_TOKEN_PACKAGES.map((p) => p.discountPercent);
    expect([...discounts].sort((a, b) => a - b)).toEqual(discounts);
  });
});

describe('plans', () => {
  it('matches ARCHITECTURE entitlements', () => {
    expect(PLANS.free.entitlements).toMatchObject({ maxQuality: '720p', watermark: true, renderMinutesPerMonth: 30, monthlyTokens: 10 });
    expect(PLANS.pro.entitlements).toMatchObject({ maxQuality: '1080p', watermark: false, monthlyTokens: 200, renderMinutesPerMonth: 300, premiumTemplates: true, priorityQueue: true });
    expect(PLANS.business.entitlements).toMatchObject({ teams: true, brandKit: true, apiAccess: true, sharedWallet: true, monthlyTokens: 1000 });
  });
  it('planAtLeast', () => {
    expect(planAtLeast('business', 'pro')).toBe(true);
    expect(planAtLeast('free', 'pro')).toBe(false);
  });
});
