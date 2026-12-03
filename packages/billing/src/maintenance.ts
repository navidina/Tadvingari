import type { DbOrTx } from '@tadvingari/db';
import { releaseHeldEarnings } from './marketplace';
import { expireSubscriptions, runSubscriptionGrants } from './subscriptions';
import { expireGrants, expireStaleReservations } from './wallet';

export interface MaintenanceResult {
  staleReservationsReleased: number;
  subscriptionsEnded: number;
  subscriptionGrants: number;
  lotsExpired: number;
  tokensExpired: number;
  earningsReleased: number;
}

/**
 * Periodic billing housekeeping (run e.g. every 10 minutes from a scheduler/worker). Every step is
 * idempotent, so overlapping runs are safe:
 *   1. release reservations past their TTL (lost jobs) → refunds,
 *   2. end subscriptions past their period and refresh plan caches,
 *   3. issue due monthly subscription grants,
 *   4. expire token lots past their expiry,
 *   5. make held marketplace earnings payable.
 */
export async function runBillingMaintenance(db: DbOrTx, now: Date = new Date()): Promise<MaintenanceResult> {
  const staleReservationsReleased = await expireStaleReservations(db, now);
  const subscriptionsEnded = await expireSubscriptions(db, now);
  const subscriptionGrants = await runSubscriptionGrants(db, now);
  const expired = await expireGrants(db, now);
  const earningsReleased = await releaseHeldEarnings(db, now);
  return {
    staleReservationsReleased,
    subscriptionsEnded,
    subscriptionGrants,
    lotsExpired: expired.lotsExpired,
    tokensExpired: expired.tokensExpired,
    earningsReleased,
  };
}
