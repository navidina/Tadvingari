import type { DbOrTx } from '@tadvingari/db';
import type { PlanId } from '@tadvingari/shared';
import type {
  CreditInput,
  CreditResult,
  ExpireResult,
  ReleaseResult,
  ReserveInput,
  Reservation,
  SettleResult,
  WalletBalance,
  WalletOwner,
} from './types';

type WalletRow = typeof import('@tadvingari/db').wallets.$inferSelect;

/** Fetch the owner's wallet, creating an empty one if missing (race-safe). */
export async function getOrCreateWallet(db: DbOrTx, owner: WalletOwner): Promise<WalletRow> {
  void db;
  void owner;
  throw new Error('not implemented');
}

export async function getBalance(db: DbOrTx, walletId: string): Promise<WalletBalance> {
  void db;
  void walletId;
  throw new Error('not implemented');
}

/** Add tokens as a new lot + ledger row (purchase, grant, refund, adjust…). */
export async function credit(db: DbOrTx, input: CreditInput): Promise<CreditResult> {
  void db;
  void input;
  throw new Error('not implemented');
}

/** Hold tokens for a job. Throws AppError('INSUFFICIENT_TOKENS') (HTTP 402) when available < amount. */
export async function reserve(db: DbOrTx, input: ReserveInput): Promise<Reservation> {
  void db;
  void input;
  throw new Error('not implemented');
}

/** Charge `actualAmount` (≤ reserved) consuming lots by soonest expiry; release the remainder. Idempotent. */
export async function settle(db: DbOrTx, reservationId: string, actualAmount: number): Promise<SettleResult> {
  void db;
  void reservationId;
  void actualAmount;
  throw new Error('not implemented');
}

/** Release a reservation without charging (job failed / canceled). Idempotent. */
export async function release(db: DbOrTx, reservationId: string, reason?: string): Promise<ReleaseResult> {
  void db;
  void reservationId;
  void reason;
  throw new Error('not implemented');
}

/** Zero out expired lots (monthly grants at Jalali month end, old packages) with `expire` ledger rows. */
export async function expireGrants(db: DbOrTx, now: Date = new Date()): Promise<ExpireResult> {
  void db;
  void now;
  throw new Error('not implemented');
}

/** Issue the plan's monthly tokens (expire at end of the Jalali month). Idempotent per wallet+month. */
export async function grantMonthly(db: DbOrTx, input: { walletId: string; plan: PlanId; now?: Date }): Promise<CreditResult | null> {
  void db;
  void input;
  throw new Error('not implemented');
}
