import { z } from 'zod';

/*
 * Token economy. `estimateTokens` is the single source of truth: the API shows it before an
 * operation runs and the worker charges with it. Per-op token counts may be overridden from the
 * DB table `pricing_config` (key `op_costs`), passed in as `overrides`.
 */

export const TOKEN_OPS = [
  'render',
  'transcribe',
  'silence_cut',
  'tts',
  'director',
  'text_to_video',
  'long_to_shorts',
  'translate',
  'dub',
  'image_gen',
  'bg_remove',
  'cover',
  'video_gen',
] as const;
export type TokenOp = (typeof TOKEN_OPS)[number];
export const tokenOpSchema = z.enum(TOKEN_OPS);

export type TokenUnit = 'free' | 'per_minute' | 'per_video' | 'per_image' | 'per_cover' | 'per_5s';

export interface OpCost {
  /** Base tokens per unit. */
  tokens: number;
  unit: TokenUnit;
  labelFa: string;
  unitLabelFa: string;
  /** Requires a preview + explicit confirmation before charging (expensive ops). */
  requiresConfirmation: boolean;
}

export const OP_COSTS: Record<TokenOp, OpCost> = {
  render: { tokens: 0, unit: 'free', labelFa: 'رندر و خروجی', unitLabelFa: '—', requiresConfirmation: false },
  transcribe: { tokens: 1, unit: 'per_minute', labelFa: 'زیرنویس فارسی خودکار', unitLabelFa: 'هر دقیقه', requiresConfirmation: false },
  silence_cut: { tokens: 1, unit: 'per_minute', labelFa: 'برش خودکار سکوت', unitLabelFa: 'هر دقیقه', requiresConfirmation: false },
  tts: { tokens: 3, unit: 'per_minute', labelFa: 'صداگذاری فارسی', unitLabelFa: 'هر دقیقه', requiresConfirmation: false },
  director: { tokens: 5, unit: 'per_video', labelFa: 'کارگردان هوشمند', unitLabelFa: 'هر ویدیو', requiresConfirmation: false },
  text_to_video: { tokens: 5, unit: 'per_video', labelFa: 'ساخت ویدیو از متن', unitLabelFa: 'هر ویدیو + صداگذاری و زیرنویس', requiresConfirmation: false },
  long_to_shorts: { tokens: 2, unit: 'per_minute', labelFa: 'ویدیوی بلند به ریلز', unitLabelFa: 'هر دقیقهٔ ویدیوی منبع', requiresConfirmation: false },
  translate: { tokens: 1, unit: 'per_minute', labelFa: 'ترجمهٔ زیرنویس', unitLabelFa: 'هر دقیقه', requiresConfirmation: false },
  dub: { tokens: 4, unit: 'per_minute', labelFa: 'دوبله', unitLabelFa: 'هر دقیقه', requiresConfirmation: false },
  image_gen: { tokens: 4, unit: 'per_image', labelFa: 'تولید تصویر', unitLabelFa: 'هر تصویر', requiresConfirmation: false },
  bg_remove: { tokens: 1, unit: 'per_image', labelFa: 'حذف پس‌زمینه', unitLabelFa: 'هر تصویر', requiresConfirmation: false },
  cover: { tokens: 4, unit: 'per_cover', labelFa: 'ساخت کاور', unitLabelFa: 'هر کاور', requiresConfirmation: false },
  video_gen: { tokens: 40, unit: 'per_5s', labelFa: 'تولید کلیپ با مدل ویدیویی', unitLabelFa: 'هر ۵ ثانیه', requiresConfirmation: true },
};

export type OpCostOverrides = Partial<Record<TokenOp, number>>;
export const opCostOverridesSchema: z.ZodType<OpCostOverrides> = z.partialRecord(
  tokenOpSchema,
  z.number().int().min(0),
);

export interface EstimateInput {
  /** Media length in seconds (source for transcribe/silence_cut/long_to_shorts/translate/dub; output for tts/text_to_video/video_gen). */
  seconds?: number;
  /** Number of items (images, covers, videos). Default 1. */
  count?: number;
}

/** "Per started minute": 0 s → 0, 1..60 s → 1, 61 s → 2. */
export function startedMinutes(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.ceil(seconds / 60 - 1e-9);
}

/** Number of started 5-second blocks (video_gen). */
export function started5s(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.ceil(seconds / 5 - 1e-9);
}

function costOf(op: TokenOp, overrides?: OpCostOverrides): number {
  return overrides?.[op] ?? OP_COSTS[op].tokens;
}

/**
 * Tokens charged for an operation.
 * - per_minute ops: tokens × started minutes (min 1 minute when seconds is missing/0)
 * - per item ops: tokens × count
 * - text_to_video: base + tts(seconds) + transcribe(seconds)
 * - video_gen: tokens × started 5 s blocks (min one block)
 */
export function estimateTokens(op: TokenOp, input: EstimateInput = {}, overrides?: OpCostOverrides): number {
  const count = Math.max(1, Math.floor(input.count ?? 1));
  const seconds = Math.max(0, input.seconds ?? 0);
  const minutes = Math.max(1, startedMinutes(seconds));
  const base = costOf(op, overrides);
  switch (OP_COSTS[op].unit) {
    case 'free':
      return 0;
    case 'per_minute':
      return base * minutes * count;
    case 'per_5s':
      return base * Math.max(1, started5s(seconds)) * count;
    case 'per_video':
      if (op === 'text_to_video') {
        return (base + costOf('tts', overrides) * minutes + costOf('transcribe', overrides) * minutes) * count;
      }
      return base * count;
    case 'per_image':
    case 'per_cover':
      return base * count;
  }
}

/** Ops that are free (no wallet reservation needed). */
export function isFreeOp(op: TokenOp): boolean {
  return OP_COSTS[op].unit === 'free';
}

// ---------------------------------------------------------------------------
// Pricing (Rial per token)
// ---------------------------------------------------------------------------

export interface TokenPricingInput {
  /** Average provider cost (USD) of one token's worth of work. */
  costUsdPerToken: number;
  /** Rial per USD (free-market rate). */
  fxRate: number;
  /** Buffer for FX volatility, e.g. 0.15 = 15 %. */
  fxBuffer: number;
  /** Margin multiplier, e.g. 2.5 → 60 % gross margin before buffer. */
  margin: number;
}

/** Seed defaults; runtime values come from `pricing_config`. */
export const DEFAULT_TOKEN_PRICING: TokenPricingInput = {
  costUsdPerToken: 0.01,
  fxRate: 1_000_000,
  fxBuffer: 0.15,
  margin: 2.5,
};

/** Target minimum gross margin on AI operations. */
export const TARGET_AI_GROSS_MARGIN = 0.6;

/**
 * Rial price per token = costUsdPerToken × fxRate × (1 + fxBuffer) × margin,
 * rounded **up** to a whole Toman (multiple of 10 Rial).
 */
export function priceTokenRial(p: TokenPricingInput): number {
  const raw = p.costUsdPerToken * p.fxRate * (1 + p.fxBuffer) * p.margin;
  return Math.ceil(raw / 10 - 1e-9) * 10;
}

/** Gross margin of selling one token at `priceRial` given its provider cost. */
export function grossMargin(priceRial: number, costUsdPerToken: number, fxRate: number): number {
  if (priceRial <= 0) return 0;
  return 1 - (costUsdPerToken * fxRate) / priceRial;
}

// ---------------------------------------------------------------------------
// Token packages (volume discount, not a lower base price)
// ---------------------------------------------------------------------------

export interface TokenPackageDef {
  id: string;
  nameFa: string;
  tokens: number;
  /** Volume discount applied to `tokens × pricePerToken`. */
  discountPercent: number;
  /** Purchased tokens expire after this many days. */
  expiresInDays: number;
  sortOrder: number;
}

export const DEFAULT_TOKEN_PACKAGES: TokenPackageDef[] = [
  { id: 'starter', nameFa: 'بستهٔ شروع', tokens: 50, discountPercent: 0, expiresInDays: 365, sortOrder: 1 },
  { id: 'creator', nameFa: 'بستهٔ تولیدکننده', tokens: 150, discountPercent: 5, expiresInDays: 365, sortOrder: 2 },
  { id: 'growth', nameFa: 'بستهٔ رشد', tokens: 400, discountPercent: 10, expiresInDays: 365, sortOrder: 3 },
  { id: 'agency', nameFa: 'بستهٔ آژانس', tokens: 1200, discountPercent: 20, expiresInDays: 730, sortOrder: 4 },
];

/** Package price in Rial (rounded up to a whole Toman). */
export function packagePriceRial(pkg: Pick<TokenPackageDef, 'tokens' | 'discountPercent'>, tokenPriceRial: number): number {
  const gross = pkg.tokens * tokenPriceRial * (1 - pkg.discountPercent / 100);
  return Math.ceil(gross / 10 - 1e-9) * 10;
}

// ---------------------------------------------------------------------------
// Ledger vocabulary (mirrors DB enums)
// ---------------------------------------------------------------------------

export const WALLET_TX_TYPES = [
  'purchase',
  'grant',
  'subscription_grant',
  'reserve',
  'settle',
  'release',
  'refund',
  'adjust',
  'referral_bonus',
  'marketplace_sale',
  'marketplace_payout',
  'expire',
] as const;
export type WalletTxType = (typeof WALLET_TX_TYPES)[number];

export const WALLET_TX_LABELS_FA: Record<WalletTxType, string> = {
  purchase: 'خرید توکن',
  grant: 'هدیهٔ ماهانه',
  subscription_grant: 'توکن اشتراک',
  reserve: 'رزرو برای عملیات',
  settle: 'کسر بابت عملیات',
  release: 'آزادسازی رزرو',
  refund: 'بازگشت توکن',
  adjust: 'اصلاح دستی',
  referral_bonus: 'پاداش معرفی',
  marketplace_sale: 'فروش قالب',
  marketplace_payout: 'تسویهٔ درآمد بازارچه',
  expire: 'انقضای توکن',
};

/** Where a token lot came from (determines expiry and consumption order). */
export const TOKEN_LOT_SOURCES = ['purchase', 'grant', 'subscription_grant', 'referral_bonus', 'adjust', 'refund', 'marketplace_sale'] as const;
export type TokenLotSource = (typeof TOKEN_LOT_SOURCES)[number];

export const WALLET_OWNER_TYPES = ['user', 'team'] as const;
export type WalletOwnerType = (typeof WALLET_OWNER_TYPES)[number];
