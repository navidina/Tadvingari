/*
 * Wallet, billing, plans, payments and invoices endpoints (`/v1/wallet`, `/v1/billing`,
 * `/v1/plans`, `/v1/payments`, `/v1/invoices`, `/v1/users/me/legal|usage`). Wire types mirror the
 * API route modules.
 */
import type {
  BillingPeriod,
  InvoiceBuyer,
  InvoiceDto,
  JobType,
  PaymentDto,
  PaymentStartResponse,
  PlanDto,
  PlanEntitlements,
  PlanId,
  TokenLotSource,
  TokenOp,
  TokenPackageDto,
  WalletDto,
  WalletTransactionDto,
  WalletTxType,
} from '@tadvingari/shared';
import type { ApiClient } from '../api';
import { teamHeaders, type CursorPage, type ItemsResponse } from './common';

export interface WalletView extends WalletDto {
  bySource: Partial<Record<TokenLotSource, number>>;
  teamId: string | null;
}

export interface WalletTransactionView extends WalletTransactionDto {
  type: WalletTxType;
  typeLabelFa: string;
  reservedDelta: number;
}

export interface CheckoutResponse extends PaymentStartResponse {
  subtotalRial: number;
  vatRial: number;
}

export interface TokenPricingInfo {
  pricePerTokenRial: number;
  ops: { op: TokenOp; tokens: number; unit: string; labelFa: string; unitLabelFa: string }[];
}

export interface RenderQuota {
  limitSec: number;
  usedSec: number;
  remainingSec: number;
  renders: number;
}

export interface EntitlementsResponse {
  plan: PlanId;
  entitlements: PlanEntitlements;
  subscriptionId: string | null;
  periodEnd: string | null;
  renderQuota: RenderQuota;
  priority: number;
  teamId: string | null;
}

export interface SubscriptionView {
  id: string;
  ownerType: 'user' | 'team';
  teamId: string | null;
  planId: PlanId;
  period: BillingPeriod;
  status: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  createdAt: string;
}

export interface InvoiceSeller {
  name?: string;
  nationalId?: string;
  economicCode?: string;
  address?: string;
  postalCode?: string;
  phone?: string;
  [k: string]: unknown;
}

export interface InvoiceView extends InvoiceDto {
  vatPercent: number;
  fiscalYear: number;
  seller: InvoiceSeller | null;
}

export type PaymentResultStatus = 'paid' | 'already_paid' | 'canceled' | 'failed' | 'error';

export interface UsageSummary {
  period: string;
  periodStart: string;
  periodEnd: string;
  plan: PlanId;
  teamId: string | null;
  renderMinutes: { limit: number; used: number; remaining: number; renders: number };
  tokens: {
    balance: number;
    reserved: number;
    available: number;
    spentThisPeriod: number;
    grantedThisPeriod: number;
    nextExpiry: { tokens: number; expiresAt: string } | null;
  };
  jobs: { type: JobType; succeeded: number; failed: number; tokensCharged: number }[];
  exportsThisPeriod: number;
}

export function createBillingApi(client: ApiClient) {
  return {
    // Public catalogue
    plans: () => client.get<ItemsResponse<PlanDto>>('/v1/plans', undefined, { anonymous: true }),
    packages: () => client.get<ItemsResponse<TokenPackageDto>>('/v1/wallet/packages', undefined, { anonymous: true }),
    pricing: () => client.get<TokenPricingInfo>('/v1/billing/pricing', undefined, { anonymous: true }),

    // Wallet
    wallet: (teamId: string | null) => client.get<WalletView>('/v1/wallet', undefined, { headers: teamHeaders(teamId) }),
    transactions: (teamId: string | null, opts: { cursor?: string | null; limit?: number; type?: WalletTxType[] } = {}) =>
      client.get<CursorPage<WalletTransactionView>>(
        '/v1/wallet/transactions',
        { cursor: opts.cursor ?? undefined, limit: opts.limit ?? 20, type: opts.type?.length ? opts.type.join(',') : undefined },
        { headers: teamHeaders(teamId) },
      ),
    usage: (teamId: string | null) => client.get<UsageSummary>('/v1/users/me/usage', undefined, { headers: teamHeaders(teamId) }),
    entitlements: (teamId: string | null) => client.get<EntitlementsResponse>('/v1/billing/entitlements', undefined, { headers: teamHeaders(teamId) }),

    // Checkout
    buyPackage: (teamId: string | null, packageId: string, buyer?: InvoiceBuyer) =>
      client.post<CheckoutResponse>('/v1/wallet/purchase', { packageId, ...(buyer ? { buyer } : {}) }, { headers: teamHeaders(teamId) }),
    subscribe: (teamId: string | null, planId: Exclude<PlanId, 'free'>, period: BillingPeriod, buyer?: InvoiceBuyer) =>
      client.post<CheckoutResponse>('/v1/billing/subscribe', { planId, period, ...(buyer ? { buyer } : {}) }, { headers: teamHeaders(teamId) }),
    subscriptions: (teamId: string | null) => client.get<ItemsResponse<SubscriptionView>>('/v1/billing/subscriptions', undefined, { headers: teamHeaders(teamId) }),
    cancelSubscription: (teamId: string | null, id: string) => client.post<SubscriptionView>(`/v1/billing/subscriptions/${encodeURIComponent(id)}/cancel`, {}, { headers: teamHeaders(teamId) }),
    resumeSubscription: (teamId: string | null, id: string) => client.post<SubscriptionView>(`/v1/billing/subscriptions/${encodeURIComponent(id)}/resume`, {}, { headers: teamHeaders(teamId) }),

    // Payments & invoices
    payments: (teamId: string | null) => client.get<ItemsResponse<PaymentDto>>('/v1/payments', undefined, { headers: teamHeaders(teamId) }),
    payment: (id: string) => client.get<PaymentDto>(`/v1/payments/${encodeURIComponent(id)}`),
    invoices: (teamId: string | null) => client.get<ItemsResponse<InvoiceView>>('/v1/invoices', { limit: 100 }, { headers: teamHeaders(teamId) }),
    invoice: (id: string) => client.get<InvoiceView>(`/v1/invoices/${encodeURIComponent(id)}`),
    setInvoiceBuyer: (id: string, buyer: InvoiceBuyer) => client.put<InvoiceView>(`/v1/invoices/${encodeURIComponent(id)}/buyer`, buyer),
    invoiceLink: (id: string) => client.get<{ url: string; expiresAt: string }>(`/v1/invoices/${encodeURIComponent(id)}/link`),

    // Legal info (default invoice buyer)
    legal: () => client.get<{ legalInfo: InvoiceBuyer | null }>('/v1/users/me/legal'),
    saveLegal: (info: InvoiceBuyer) => client.put<{ legalInfo: InvoiceBuyer }>('/v1/users/me/legal', info),
    clearLegal: () => client.delete<{ ok: true }>('/v1/users/me/legal'),
  };
}

export type BillingApi = ReturnType<typeof createBillingApi>;
