/*
 * Live preview of the admin pricing editor: Rial price per token and package prices for a draft
 * of the four token-price inputs (same formula as the API: cost × fx × (1 + buffer) × margin,
 * rounded up to 10 Rial), plus the resulting gross margin against the provider cost.
 */
import { DEFAULT_TOKEN_PACKAGES, grossMargin, packagePriceRial, priceTokenRial, toEnglishDigits, type TokenPricingInput } from '@tadvingari/shared';

export const PRICE_KEYS = {
  fx_rate_rial_per_usd: 'fxRate',
  fx_buffer: 'fxBuffer',
  margin: 'margin',
  token_cost_usd: 'costUsdPerToken',
} as const satisfies Record<string, keyof TokenPricingInput>;

export type PriceKey = keyof typeof PRICE_KEYS;

export function isPriceKey(key: string): key is PriceKey {
  return key in PRICE_KEYS;
}

/** Parses a number typed in the editor (Persian/Arabic digits, thousands separators). */
export function parseDraftNumber(input: string): number | null {
  const v = toEnglishDigits(input).replace(/[,٬\s]/g, '').replace('٫', '.');
  if (!v || !/^-?\d*(\.\d+)?$/.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export interface PricingPreview {
  pricePerTokenRial: number;
  grossMargin: number;
  packages: { id: string; nameFa: string; tokens: number; discountPercent: number; priceRial: number }[];
}

export function previewPricing(input: TokenPricingInput): PricingPreview {
  const price = priceTokenRial(input);
  return {
    pricePerTokenRial: price,
    grossMargin: grossMargin(price, input.costUsdPerToken, input.fxRate),
    packages: DEFAULT_TOKEN_PACKAGES.map((p) => ({ id: p.id, nameFa: p.nameFa, tokens: p.tokens, discountPercent: p.discountPercent, priceRial: packagePriceRial(p, price) })),
  };
}

/** Applies draft edits (by config key) on top of the current pricing inputs. Invalid drafts are ignored. */
export function applyDrafts(base: TokenPricingInput, drafts: Partial<Record<PriceKey, string>>): TokenPricingInput {
  const out = { ...base };
  for (const [key, field] of Object.entries(PRICE_KEYS) as [PriceKey, keyof TokenPricingInput][]) {
    const raw = drafts[key];
    if (raw === undefined) continue;
    const n = parseDraftNumber(raw);
    if (n !== null && n >= 0) out[field] = n;
  }
  return out;
}
