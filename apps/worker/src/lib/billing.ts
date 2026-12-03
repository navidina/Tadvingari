import { getEffectivePlan, getOpCostOverrides, readPricingConfig, PRICING_KEYS } from '@tadvingari/billing';
import type { DbOrTx } from '@tadvingari/db';
import type { PriorityLevel } from '@tadvingari/queue';
import { estimateTokens, PLANS, type EstimateInput, type PlanEntitlements, type PlanId, type TokenOp } from '@tadvingari/shared';
import type { JobOwner } from './owner';

/** Tokens for an operation with the live per-op overrides from `pricing_config` (same formula the API reserved with). */
export async function tokensFor(db: DbOrTx, op: TokenOp, input: EstimateInput = {}): Promise<number> {
  return estimateTokens(op, input, await getOpCostOverrides(db));
}

/** Provider USD cost per unit from `pricing_config.provider_usd_costs` (e.g. 'render.cpu.per_min'). */
export async function providerUnitCost(db: DbOrTx, key: string, fallback: number): Promise<number> {
  const map = await readPricingConfig(db);
  const costs = map.get(PRICING_KEYS.providerUsdCosts);
  const v = costs && typeof costs === 'object' ? (costs as Record<string, unknown>)[key] : undefined;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Sum USD costs of provider calls (rounded to the DB column precision). */
export function sumUsd(...costs: (number | undefined | null)[]): number {
  const total = costs.reduce<number>((s, c) => s + (typeof c === 'number' && Number.isFinite(c) ? c : 0), 0);
  return Math.round(total * 1e6) / 1e6;
}

export interface OwnerPlan {
  plan: PlanId;
  entitlements: PlanEntitlements;
}

/** Effective plan of the job owner (free for ownerless internal jobs). */
export async function ownerPlan(db: DbOrTx, owner: JobOwner, now: Date): Promise<OwnerPlan> {
  if (!owner.userId) return { plan: 'free', entitlements: PLANS.free.entitlements };
  const p = await getEffectivePlan(db, { userId: owner.userId, teamId: owner.teamId }, now);
  return { plan: p.plan, entitlements: p.entitlements };
}

/** BullMQ priority for a plan: paid plans with the fast lane → high, free → low (renders are CPU-heavy). */
export function priorityForPlan(plan: OwnerPlan): PriorityLevel {
  if (plan.entitlements.priorityQueue) return 'high';
  return plan.plan === 'free' ? 'low' : 'normal';
}
