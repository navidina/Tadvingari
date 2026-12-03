/*
 * Plan / package / op-cost view models from the shared defaults (landing page) or the API DTOs.
 * Pure (unit tested); rendered by catalog.tsx.
 */
import {
  DEFAULT_TOKEN_PACKAGES,
  DEFAULT_TOKEN_PRICING,
  OP_COSTS,
  packagePriceRial,
  PLANS,
  PLAN_IDS,
  priceTokenRial,
  TOKEN_OPS,
  type PlanDto,
  type PlanId,
  type TokenPackageDto,
} from '@tadvingari/shared';

export interface PlanView {
  id: PlanId;
  nameFa: string;
  descriptionFa: string;
  featuresFa: string[];
  priceRial: { monthly: number; yearly: number };
}

/** Plans from the shared defaults (landing page; the API serves the live catalogue). */
export function defaultPlans(): PlanView[] {
  return PLAN_IDS.map((id) => {
    const p = PLANS[id];
    return { id, nameFa: p.nameFa, descriptionFa: p.descriptionFa, featuresFa: p.featuresFa, priceRial: { ...p.defaultPriceRial } };
  });
}

export function planViewFromDto(p: PlanDto): PlanView {
  return { id: p.id, nameFa: p.nameFa, descriptionFa: p.descriptionFa, featuresFa: p.featuresFa, priceRial: p.priceRial };
}

/** Token packages priced with the default token price (landing page). */
export function defaultPackages(): TokenPackageDto[] {
  const price = priceTokenRial(DEFAULT_TOKEN_PRICING);
  return DEFAULT_TOKEN_PACKAGES.map((p) => ({
    id: p.id,
    nameFa: p.nameFa,
    tokens: p.tokens,
    discountPercent: p.discountPercent,
    priceRial: packagePriceRial(p, price),
    listPriceRial: packagePriceRial({ tokens: p.tokens, discountPercent: 0 }, price),
    expiresInDays: p.expiresInDays,
  }));
}

/** Months saved by paying yearly (e.g. 12 × monthly − yearly) as whole months. */
export function yearlySavingMonths(plan: Pick<PlanView, 'priceRial'>): number {
  const { monthly, yearly } = plan.priceRial;
  if (monthly <= 0 || yearly <= 0) return 0;
  return Math.max(0, Math.round((monthly * 12 - yearly) / monthly));
}

/** Token cost of every operation (from the shared token economy). */
export interface OpCostRow {
  op: string;
  tokens: number;
  labelFa: string;
  unitLabelFa: string;
}

/** Default per-operation costs from the shared token economy (live values come from /v1/billing/pricing). */
export function defaultOpCosts(): OpCostRow[] {
  return TOKEN_OPS.map((op) => ({ op, tokens: OP_COSTS[op].tokens, labelFa: OP_COSTS[op].labelFa, unitLabelFa: OP_COSTS[op].unitLabelFa }));
}
