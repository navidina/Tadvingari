import type { DbOrTx } from '@tadvingari/db';
import type { EffectivePlan, RenderQuota, TokenPricing } from './types';

/** Effective plan for a user (or a team when `teamId` is given) from active subscriptions. */
export async function getEffectivePlan(db: DbOrTx, subject: { userId: string; teamId?: string | null }): Promise<EffectivePlan> {
  void db;
  void subject;
  throw new Error('not implemented');
}

/** Render minutes used/remaining this Jalali month. */
export async function getRenderQuota(db: DbOrTx, userId: string, now?: Date): Promise<RenderQuota> {
  void db;
  void userId;
  void now;
  throw new Error('not implemented');
}

/** Add rendered seconds to this month's usage. */
export async function recordRenderUsage(db: DbOrTx, input: { userId: string; teamId?: string | null; seconds: number; now?: Date }): Promise<RenderQuota> {
  void db;
  void input;
  throw new Error('not implemented');
}

/** Current Rial price per token from `pricing_config` (falls back to shared defaults). */
export async function getTokenPricing(db: DbOrTx): Promise<TokenPricing> {
  void db;
  throw new Error('not implemented');
}
