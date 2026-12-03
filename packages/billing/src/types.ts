import type {
  BillingPeriod,
  InvoiceBuyer,
  PlanEntitlements,
  PlanId,
  TokenLotSource,
  TokenOp,
  WalletOwnerType,
  WalletTxType,
} from '@tadvingari/shared';

/** Who owns a wallet. */
export type WalletOwner = { type: 'user'; userId: string } | { type: 'team'; teamId: string };

export interface ExpiryInfo {
  tokens: number;
  expiresAt: Date;
}

export interface WalletBalance {
  walletId: string;
  ownerType: WalletOwnerType;
  balance: number;
  reserved: number;
  /** balance − reserved */
  available: number;
  /** Remaining tokens per lot source (sums to `balance`). */
  bySource: Partial<Record<TokenLotSource, number>>;
  /** Tokens that expire soonest (all lots sharing the earliest expiry instant) and when. */
  nextExpiry: ExpiryInfo | null;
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
  /**
   * Makes the credit idempotent per wallet: a second credit with the same key returns the first
   * result (`duplicate: true`) without adding tokens. Use e.g. `payment:<id>`, `monthly:free:1405-10`.
   */
  idempotencyKey?: string;
  now?: Date;
}

export interface CreditResult {
  lotId: string;
  transactionId: string;
  balanceAfter: number;
  /** True when the idempotency key had already been applied (nothing changed). */
  duplicate: boolean;
}

export interface DebitInput {
  walletId: string;
  amount: number;
  /** Ledger type of the debit row (default 'settle'). */
  txType?: WalletTxType;
  refType?: string;
  refId?: string;
  descriptionFa?: string;
  createdById?: string;
  meta?: Record<string, unknown>;
  idempotencyKey?: string;
  now?: Date;
}

export interface LotAllocation {
  lotId: string;
  amount: number;
}

export interface DebitResult {
  transactionId: string;
  balanceAfter: number;
  allocations: LotAllocation[];
  duplicate: boolean;
}

export interface ReserveInput {
  walletId: string;
  amount: number;
  op: TokenOp;
  jobId?: string;
  userId?: string;
  /** Auto-release stale reservations after this many seconds (default 24h). */
  ttlSec?: number;
  now?: Date;
}

export interface Reservation {
  id: string;
  walletId: string;
  amount: number;
  status: 'active' | 'settled' | 'released' | 'expired';
  /** Lots earmarked (soonest expiry first) for this reservation. */
  allocations: LotAllocation[];
  expiresAt: Date | null;
}

export interface SettleResult {
  reservationId: string;
  charged: number;
  released: number;
  balanceAfter: number;
  /** True when the reservation had already been settled (idempotent repeat). */
  alreadySettled?: boolean;
}

export interface ReleaseResult {
  reservationId: string;
  released: number;
}

export interface ExpireResult {
  walletsTouched: number;
  lotsExpired: number;
  tokensExpired: number;
}

export interface EffectivePlan {
  plan: PlanId;
  entitlements: PlanEntitlements;
  /** Subscription row backing the plan (null for free / cached plans). */
  subscriptionId: string | null;
  periodEnd: Date | null;
}

export interface RenderQuota {
  /** Jalali month key, e.g. '1405-10'. */
  period: string;
  limitSec: number;
  usedSec: number;
  remainingSec: number;
  renders: number;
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
  /** Gateway status/error code (Zarinpal `code`). */
  code?: number | string;
  messageFa?: string;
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
  /** Used only when the payment carries no VAT breakdown (default: the payment's own rate). */
  vatPercent: number;
  issuedAt?: Date;
}

export interface VatBreakdown {
  subtotalRial: number;
  vatPercent: number;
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
