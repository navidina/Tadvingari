import type { BillingPeriod, InvoiceBuyer, PlanEntitlements, PlanId, TokenLotSource, TokenOp, WalletTxType } from '@tadvingari/shared';

/** Who owns a wallet. */
export type WalletOwner = { type: 'user'; userId: string } | { type: 'team'; teamId: string };

export interface WalletBalance {
  walletId: string;
  balance: number;
  reserved: number;
  /** balance − reserved */
  available: number;
}

export interface CreditInput {
  walletId: string;
  amount: number;
  source: TokenLotSource;
  /** Ledger type; defaults from source (purchase → 'purchase', grant → 'grant', …). */
  txType?: WalletTxType;
  expiresAt?: Date | null;
  refType?: string;
  refId?: string;
  descriptionFa?: string;
  createdById?: string;
  meta?: Record<string, unknown>;
}

export interface CreditResult {
  lotId: string;
  transactionId: string;
  balanceAfter: number;
}

export interface ReserveInput {
  walletId: string;
  amount: number;
  op: TokenOp;
  jobId?: string;
  userId?: string;
  /** Auto-release stale reservations after this many seconds (default 24h). */
  ttlSec?: number;
}

export interface Reservation {
  id: string;
  walletId: string;
  amount: number;
  status: 'active' | 'settled' | 'released' | 'expired';
}

export interface SettleResult {
  reservationId: string;
  charged: number;
  released: number;
  balanceAfter: number;
}

export interface ReleaseResult {
  reservationId: string;
  released: number;
}

export interface ExpireResult {
  lotsExpired: number;
  tokensExpired: number;
}

export interface EffectivePlan {
  plan: PlanId;
  entitlements: PlanEntitlements;
  /** Subscription row backing the plan (null for free). */
  subscriptionId: string | null;
  periodEnd: Date | null;
}

export interface RenderQuota {
  /** Jalali month key, e.g. '1405-10'. */
  period: string;
  limitSec: number;
  usedSec: number;
  remainingSec: number;
}

export interface TokenPricing {
  pricePerTokenRial: number;
  fxRate: number;
  fxBuffer: number;
  margin: number;
  costUsdPerToken: number;
}

// --- Payments ------------------------------------------------------------------

export interface PaymentRequestInput {
  amountRial: number;
  descriptionFa: string;
  callbackUrl: string;
  /** Our payment id; echoed back for reconciliation. */
  orderId: string;
  mobile?: string;
  email?: string;
}

export interface PaymentRequestResult {
  /** Gateway token (Zarinpal `authority`). */
  authority: string;
  redirectUrl: string;
  raw: Record<string, unknown>;
}

export interface PaymentVerifyInput {
  authority: string;
  amountRial: number;
  /** Query params the gateway appended to the callback (e.g. Status=OK). */
  callbackQuery?: Record<string, string | undefined>;
}

export interface PaymentVerifyResult {
  ok: boolean;
  /** Bank reference id when ok. */
  refId?: string;
  cardPanMasked?: string;
  /** True when this authority was already verified earlier (idempotent callback). */
  alreadyVerified?: boolean;
  raw: Record<string, unknown>;
}

/** Iranian payment gateway adapter (mock for dev/tests, Zarinpal in prod). */
export interface PaymentGateway {
  readonly name: 'mock' | 'zarinpal' | (string & {});
  request(input: PaymentRequestInput): Promise<PaymentRequestResult>;
  verify(input: PaymentVerifyInput): Promise<PaymentVerifyResult>;
}

// --- Invoices ------------------------------------------------------------------

export interface SellerInfo {
  legalName: string;
  nationalId?: string | null;
  economicCode?: string | null;
  address?: string | null;
  postalCode?: string | null;
  phone?: string | null;
}

export interface IssueInvoiceInput {
  paymentId: string;
  buyer?: InvoiceBuyer | null;
  seller: SellerInfo;
  vatPercent: number;
  issuedAt?: Date;
}

export interface VatBreakdown {
  subtotalRial: number;
  vatRial: number;
  totalRial: number;
}

export interface SubscribeInput {
  owner: WalletOwner;
  planId: Exclude<PlanId, 'free'>;
  period: BillingPeriod;
  paymentId: string;
  now?: Date;
}
