import { and, asc, desc, eq, gte, inArray, isNotNull, jobs, lt, pricingConfig, pricingConfigHistory, sql, tokenPackages, type DbOrTx } from '@tadvingari/db';
import {
  AppError,
  DEFAULT_TOKEN_PRICING,
  estimateTokens,
  OP_COSTS,
  opCostOverridesSchema,
  packagePriceRial,
  priceTokenRial,
  TARGET_AI_GROSS_MARGIN,
  TOKEN_OPS,
  type EstimateInput,
  type JobType,
  type OpCostOverrides,
  type TokenOp,
  type TokenPackageDto,
} from '@tadvingari/shared';
import type { TokenPricing } from './types';

/*
 * Token pricing driven by the `pricing_config` table:
 *   price per token (Rial) = token_cost_usd × fx_rate_rial_per_usd × (1 + fx_buffer) × margin
 * Packages get a volume discount on top of that base price (never a cut of the base price).
 * Every config change is appended to `pricing_config_history` (monthly review trail).
 */

export const PRICING_KEYS = {
  fxRate: 'fx_rate_rial_per_usd',
  fxBuffer: 'fx_buffer',
  margin: 'margin',
  costUsdPerToken: 'token_cost_usd',
  opCosts: 'op_costs',
  providerUsdCosts: 'provider_usd_costs',
  vatPercent: 'vat_percent',
  marketplaceAuthorShare: 'marketplace_author_share_percent',
  marketplaceHoldDays: 'marketplace_earning_hold_days',
  marketplaceMinPayoutRial: 'marketplace_min_payout_rial',
  hdExportTokensPerMinute: 'hd_export_tokens_per_minute',
  /** ISO time of the last explicit monthly pricing review sign-off (`acknowledgePricingReview`). */
  lastReviewedAt: 'pricing_last_reviewed_at',
} as const;

/** Roadmap: «نرخ‌ها ماهانه بازبینی شوند» — a review is due this many days after the last one. */
export const PRICING_REVIEW_INTERVAL_DAYS = 30;

/** Keys whose change counts as reviewing the token price (FX rate, buffer, margin, costs). */
export const PRICING_REVIEW_KEYS = [
  PRICING_KEYS.fxRate,
  PRICING_KEYS.fxBuffer,
  PRICING_KEYS.margin,
  PRICING_KEYS.costUsdPerToken,
  PRICING_KEYS.opCosts,
  PRICING_KEYS.providerUsdCosts,
  PRICING_KEYS.lastReviewedAt,
] as const;

export type PricingConfigMap = Map<string, unknown>;

export async function readPricingConfig(db: DbOrTx): Promise<PricingConfigMap> {
  const rows = await db.select({ key: pricingConfig.key, value: pricingConfig.value }).from(pricingConfig);
  return new Map(rows.map((r) => [r.key, r.value]));
}

function num(map: PricingConfigMap, key: string, fallback: number): number {
  const v = map.get(key);
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** Read a numeric pricing_config key (fallback when missing/invalid). */
export async function getConfigNumber(db: DbOrTx, key: string, fallback: number): Promise<number> {
  const [row] = await db.select({ value: pricingConfig.value }).from(pricingConfig).where(eq(pricingConfig.key, key));
  return num(new Map(row ? [[key, row.value]] : []), key, fallback);
}

export function pricingFromConfig(map: PricingConfigMap): TokenPricing {
  const input = {
    fxRate: num(map, PRICING_KEYS.fxRate, DEFAULT_TOKEN_PRICING.fxRate),
    fxBuffer: num(map, PRICING_KEYS.fxBuffer, DEFAULT_TOKEN_PRICING.fxBuffer),
    margin: num(map, PRICING_KEYS.margin, DEFAULT_TOKEN_PRICING.margin),
    costUsdPerToken: num(map, PRICING_KEYS.costUsdPerToken, DEFAULT_TOKEN_PRICING.costUsdPerToken),
  };
  return { ...input, pricePerTokenRial: priceTokenRial(input) };
}

/** Current Rial price per token from `pricing_config` (falls back to shared defaults). */
export async function getTokenPricing(db: DbOrTx): Promise<TokenPricing> {
  return pricingFromConfig(await readPricingConfig(db));
}

export function opCostOverridesFromConfig(map: PricingConfigMap): OpCostOverrides {
  const parsed = opCostOverridesSchema.safeParse(map.get(PRICING_KEYS.opCosts) ?? {});
  return parsed.success ? parsed.data : {};
}

export async function getOpCostOverrides(db: DbOrTx): Promise<OpCostOverrides> {
  return opCostOverridesFromConfig(await readPricingConfig(db));
}

export interface OpEstimate {
  op: TokenOp;
  tokens: number;
  priceRial: number;
  labelFa: string;
  unitLabelFa: string;
  requiresConfirmation: boolean;
}

/** Token estimate (with DB overrides) plus its Rial value at the current token price. */
export async function estimateOp(db: DbOrTx, op: TokenOp, input: EstimateInput = {}): Promise<OpEstimate> {
  const map = await readPricingConfig(db);
  const tokens = estimateTokens(op, input, opCostOverridesFromConfig(map));
  const pricing = pricingFromConfig(map);
  const def = OP_COSTS[op];
  return {
    op,
    tokens,
    priceRial: tokens * pricing.pricePerTokenRial,
    labelFa: def.labelFa,
    unitLabelFa: def.unitLabelFa,
    requiresConfirmation: def.requiresConfirmation,
  };
}

// ---------------------------------------------------------------------------------------------
// Packages
// ---------------------------------------------------------------------------------------------

export type TokenPackageRow = typeof tokenPackages.$inferSelect;

function listPrice(tokens: number, tokenPriceRial: number): number {
  return packagePriceRial({ tokens, discountPercent: 0 }, tokenPriceRial);
}

export function packageToDto(pkg: TokenPackageRow, tokenPriceRial: number): TokenPackageDto {
  return {
    id: pkg.id,
    nameFa: pkg.nameFa,
    tokens: pkg.tokens,
    discountPercent: pkg.discountPercent,
    priceRial: packagePriceRial(pkg, tokenPriceRial),
    listPriceRial: listPrice(pkg.tokens, tokenPriceRial),
    expiresInDays: pkg.expiresInDays,
  };
}

/** Active packages priced live from the current token price (volume discount applied). */
export async function listTokenPackages(db: DbOrTx, opts: { includeInactive?: boolean } = {}): Promise<TokenPackageDto[]> {
  const pricing = await getTokenPricing(db);
  const rows = await db
    .select()
    .from(tokenPackages)
    .where(opts.includeInactive ? undefined : eq(tokenPackages.active, true))
    .orderBy(asc(tokenPackages.sortOrder), asc(tokenPackages.tokens));
  return rows.map((r) => packageToDto(r, pricing.pricePerTokenRial));
}

export async function getTokenPackage(db: DbOrTx, id: string): Promise<{ row: TokenPackageRow; dto: TokenPackageDto } | null> {
  const [row] = await db.select().from(tokenPackages).where(eq(tokenPackages.id, id));
  if (!row) return null;
  const pricing = await getTokenPricing(db);
  return { row, dto: packageToDto(row, pricing.pricePerTokenRial) };
}

/** Persist live prices into `token_packages.price_rial` (after a pricing review). */
export async function recomputePackagePrices(db: DbOrTx): Promise<number> {
  const pricing = await getTokenPricing(db);
  const rows = await db.select().from(tokenPackages);
  for (const r of rows) {
    await db.update(tokenPackages).set({ priceRial: packagePriceRial(r, pricing.pricePerTokenRial) }).where(eq(tokenPackages.id, r.id));
  }
  return rows.length;
}

// ---------------------------------------------------------------------------------------------
// Config changes + history (monthly review)
// ---------------------------------------------------------------------------------------------

/** Upsert a pricing_config key and append the change to pricing_config_history. */
export async function setPricingConfig(db: DbOrTx, input: { key: string; value: unknown; changedById?: string | null; description?: string }): Promise<void> {
  if (input.value === undefined) throw new AppError('VALIDATION_ERROR', { message: 'value is required' });
  await db.transaction(async (tx) => {
    const [prev] = await tx.select().from(pricingConfig).where(eq(pricingConfig.key, input.key)).for('update');
    await tx
      .insert(pricingConfig)
      .values({ key: input.key, value: input.value, description: input.description ?? prev?.description ?? null, updatedById: input.changedById ?? null })
      .onConflictDoUpdate({
        target: pricingConfig.key,
        set: { value: input.value, updatedById: input.changedById ?? null, ...(input.description ? { description: input.description } : {}) },
      });
    await tx.insert(pricingConfigHistory).values({
      key: input.key,
      value: input.value,
      previousValue: prev?.value ?? null,
      changedById: input.changedById ?? null,
    });
  });
}

export async function getPricingHistory(db: DbOrTx, opts: { key?: string; limit?: number } = {}) {
  return db
    .select()
    .from(pricingConfigHistory)
    .where(opts.key ? eq(pricingConfigHistory.key, opts.key) : undefined)
    .orderBy(desc(pricingConfigHistory.changedAt), desc(pricingConfigHistory.id))
    .limit(Math.min(opts.limit ?? 100, 500));
}

// ---------------------------------------------------------------------------------------------
// Gross margin (KPI) and pricing review
// ---------------------------------------------------------------------------------------------

export interface MarginResult {
  revenueRial: number;
  costRial: number;
  /** 1 − cost/revenue (0 when there is no revenue). */
  margin: number;
}

/** Gross margin of one job: tokens charged at the token price vs provider USD cost at the FX rate. */
export function jobGrossMargin(job: { tokensCharged: number; providerCostUsd: number | null }, pricing: Pick<TokenPricing, 'pricePerTokenRial' | 'fxRate'>): MarginResult {
  const revenueRial = job.tokensCharged * pricing.pricePerTokenRial;
  const costRial = Math.round((job.providerCostUsd ?? 0) * pricing.fxRate);
  return { revenueRial, costRial, margin: revenueRial > 0 ? 1 - costRial / revenueRial : 0 };
}

export interface GrossMarginReport extends MarginResult {
  from: Date;
  to: Date;
  jobs: number;
  tokensCharged: number;
  providerCostUsd: number;
  target: number;
  meetsTarget: boolean;
  byType: (MarginResult & { type: JobType; jobs: number; tokensCharged: number; providerCostUsd: number; meetsTarget: boolean })[];
}

/** AI gross margin over succeeded jobs finished in [from, to), at the current token price. */
export async function grossMarginReport(db: DbOrTx, range: { from: Date; to: Date }): Promise<GrossMarginReport> {
  const pricing = await getTokenPricing(db);
  const rows = await db
    .select({
      type: jobs.type,
      jobs: sql<number>`count(*)::int`,
      tokens: sql<number>`coalesce(sum(${jobs.tokensCharged}), 0)::int`,
      cost: sql<number>`coalesce(sum(${jobs.providerCostUsd}), 0)::float8`,
    })
    .from(jobs)
    .where(and(eq(jobs.status, 'succeeded'), isNotNull(jobs.finishedAt), gte(jobs.finishedAt, range.from), lt(jobs.finishedAt, range.to)))
    .groupBy(jobs.type);
  const byType = rows
    .filter((r) => r.type !== 'render')
    .map((r) => {
      const m = jobGrossMargin({ tokensCharged: r.tokens, providerCostUsd: r.cost }, pricing);
      return { type: r.type, jobs: r.jobs, tokensCharged: r.tokens, providerCostUsd: r.cost, ...m, meetsTarget: m.margin >= TARGET_AI_GROSS_MARGIN };
    })
    .sort((a, b) => a.type.localeCompare(b.type));
  const tokensCharged = byType.reduce((s, r) => s + r.tokensCharged, 0);
  const providerCostUsd = byType.reduce((s, r) => s + r.providerCostUsd, 0);
  const total = jobGrossMargin({ tokensCharged, providerCostUsd }, pricing);
  return {
    from: range.from,
    to: range.to,
    jobs: byType.reduce((s, r) => s + r.jobs, 0),
    tokensCharged,
    providerCostUsd,
    ...total,
    target: TARGET_AI_GROSS_MARGIN,
    meetsTarget: total.margin >= TARGET_AI_GROSS_MARGIN,
    byType,
  };
}

/** Provider cost keys (pricing_config.provider_usd_costs) that make up one unit of each op. */
export const OP_PROVIDER_COST_KEYS: Record<TokenOp, string[]> = {
  render: [],
  transcribe: ['stt.whisper_service.per_min'],
  silence_cut: ['stt.whisper_service.per_min'],
  tts: ['tts.per_min'],
  director: ['llm.director.per_call'],
  text_to_video: ['llm.director.per_call', 'tts.per_min', 'stt.whisper_service.per_min'],
  long_to_shorts: ['stt.whisper_service.per_min', 'llm.director.per_call'],
  translate: ['translate.per_min'],
  dub: ['translate.per_min', 'tts.per_min'],
  image_gen: ['image_gen.per_image'],
  bg_remove: ['bg_remove.per_image'],
  cover: ['image_gen.per_image'],
  video_gen: ['video_gen.per_5s'],
};

export interface OpReview {
  op: TokenOp;
  tokensPerUnit: number;
  providerUsdPerUnit: number;
  revenueRialPerUnit: number;
  costRialPerUnit: number;
  margin: number;
  meetsTarget: boolean;
  /** Minimum tokens per unit to reach the target margin at the current token price. */
  minTokensForTarget: number;
}

export interface PricingReviewStatus {
  /** Latest of: an explicit sign-off, a change of the FX rate / buffer / margin / costs. Null = never. */
  lastReviewedAt: string | null;
  daysSince: number | null;
  intervalDays: number;
  /** True when no review happened in the last `intervalDays` (or ever). */
  due: boolean;
  dueAt: string | null;
  /** Ops whose list-price margin is below the target with the current config. */
  opsBelowTarget: string[];
}

export interface PricingReview {
  pricing: TokenPricing;
  target: number;
  review: PricingReviewStatus;
  /** Token price that would give the target margin on the average token cost (before buffer). */
  breakEvenTokenPriceRial: number;
  ops: OpReview[];
  packages: TokenPackageDto[];
}

/** When the token price was last reviewed (see PRICING_REVIEW_KEYS) and whether a review is due. */
export async function pricingReviewStatus(db: DbOrTx, now: Date = new Date(), opsBelowTarget: string[] = []): Promise<PricingReviewStatus> {
  const [row] = await db
    .select({ at: sql<Date | string | null>`max(${pricingConfigHistory.changedAt})` })
    .from(pricingConfigHistory)
    .where(inArray(pricingConfigHistory.key, [...PRICING_REVIEW_KEYS]));
  const [signoff] = await db.select({ value: pricingConfig.value }).from(pricingConfig).where(eq(pricingConfig.key, PRICING_KEYS.lastReviewedAt));
  const candidates = [row?.at ? new Date(row.at) : null, typeof signoff?.value === 'string' ? new Date(signoff.value) : null].filter(
    (d): d is Date => d !== null && !Number.isNaN(d.getTime()),
  );
  const last = candidates.length ? new Date(Math.max(...candidates.map((d) => d.getTime()))) : null;
  const daysSince = last ? Math.max(0, Math.floor((now.getTime() - last.getTime()) / 86_400_000)) : null;
  const dueAt = last ? new Date(last.getTime() + PRICING_REVIEW_INTERVAL_DAYS * 86_400_000) : null;
  return {
    lastReviewedAt: last?.toISOString() ?? null,
    daysSince,
    intervalDays: PRICING_REVIEW_INTERVAL_DAYS,
    due: !dueAt || dueAt.getTime() <= now.getTime(),
    dueAt: dueAt?.toISOString() ?? null,
    opsBelowTarget,
  };
}

/** Record the monthly review sign-off (also appended to pricing_config_history). */
export async function acknowledgePricingReview(db: DbOrTx, input: { reviewedById?: string | null; now?: Date }): Promise<PricingReviewStatus> {
  const now = input.now ?? new Date();
  await setPricingConfig(db, { key: PRICING_KEYS.lastReviewedAt, value: now.toISOString(), changedById: input.reviewedById ?? null, description: 'آخرین بازبینی ماهانهٔ نرخ توکن' });
  return pricingReviewStatus(db, now);
}

/** Monthly pricing review: per-op unit economics with the current config. */
export async function pricingReview(db: DbOrTx, now: Date = new Date()): Promise<PricingReview> {
  const map = await readPricingConfig(db);
  const pricing = pricingFromConfig(map);
  const overrides = opCostOverridesFromConfig(map);
  const providerCosts = (map.get(PRICING_KEYS.providerUsdCosts) ?? {}) as Record<string, number>;
  const ops: OpReview[] = TOKEN_OPS.filter((op) => op !== 'render').map((op) => {
    const tokensPerUnit = estimateTokens(op, { seconds: 60, count: 1 }, overrides);
    const unitSeconds = OP_COSTS[op].unit === 'per_5s' ? 5 : 60;
    const tokensForUnit = OP_COSTS[op].unit === 'per_5s' ? estimateTokens(op, { seconds: unitSeconds }, overrides) : tokensPerUnit;
    const providerUsdPerUnit = OP_PROVIDER_COST_KEYS[op].reduce((s, k) => s + (Number(providerCosts[k]) || 0), 0);
    const m = jobGrossMargin({ tokensCharged: tokensForUnit, providerCostUsd: providerUsdPerUnit }, pricing);
    const minRevenue = m.costRial / (1 - TARGET_AI_GROSS_MARGIN);
    return {
      op,
      tokensPerUnit: tokensForUnit,
      providerUsdPerUnit,
      revenueRialPerUnit: m.revenueRial,
      costRialPerUnit: m.costRial,
      margin: m.margin,
      meetsTarget: m.margin >= TARGET_AI_GROSS_MARGIN,
      minTokensForTarget: Math.ceil(minRevenue / pricing.pricePerTokenRial - 1e-9),
    };
  });
  const rows = await db.select().from(tokenPackages).where(eq(tokenPackages.active, true)).orderBy(asc(tokenPackages.sortOrder));
  return {
    pricing,
    target: TARGET_AI_GROSS_MARGIN,
    review: await pricingReviewStatus(db, now, ops.filter((o) => !o.meetsTarget).map((o) => o.op)),
    breakEvenTokenPriceRial: Math.ceil((pricing.costUsdPerToken * pricing.fxRate) / (1 - TARGET_AI_GROSS_MARGIN)),
    ops,
    packages: rows.map((r) => packageToDto(r, pricing.pricePerTokenRial)),
  };
}
