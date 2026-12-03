/* Template marketplace: browse/buy, designer area (submit, earnings, payouts) and admin review. */
import type { TemplateCategory, TemplateKind, TemplateMeta } from '@tadvingari/shared';
import type { ApiClient } from '../api';
import { teamHeaders, type ItemsResponse } from './common';

export type MarketplaceStatus = 'draft' | 'review' | 'approved' | 'rejected' | 'archived';

export interface MarketplaceListing {
  id: string;
  templateId: string;
  meta: Omit<TemplateMeta, 'id'> & Partial<Pick<TemplateMeta, 'id'>>;
  priceTokens: number;
  salesCount: number;
  previewAssetId: string | null;
  authorId: string;
  publishedAt: string | null;
}

export interface MarketplaceTemplateFull extends MarketplaceListing {
  status: MarketplaceStatus;
  rejectionReason: string | null;
  authorSharePercent: number;
  revenueTokens: number;
  packageAssetId: string | null;
  hasSource: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EarningsSummary {
  pendingRial: number;
  availableRial: number;
  requestedRial: number;
  paidRial: number;
  totalTokens: number;
  sales: number;
  minPayoutRial: number;
}

export interface EarningRow {
  id: string;
  marketplaceTemplateId: string | null;
  amountTokens: number;
  amountRial: number;
  status: 'pending' | 'available' | 'requested' | 'paid' | string;
  availableAt: string | null;
  createdAt: string;
}

export type PayoutStatus = 'requested' | 'approved' | 'paid' | 'rejected';

export interface PayoutView {
  id: string;
  authorId: string;
  amountRial: number;
  iban: string;
  accountHolder: string;
  status: PayoutStatus;
  adminNote: string | null;
  bankReference: string | null;
  processedAt: string | null;
  createdAt: string;
}

export interface PurchaseView {
  id: string;
  priceTokens: number;
  teamId: string | null;
  createdAt: string;
  template: MarketplaceListing;
}

export interface SubmitTemplateBody {
  slug: string;
  meta: Record<string, unknown>;
  priceTokens: number;
  sourceHtml?: string;
}

export function createMarketplaceApi(client: ApiClient) {
  const tpl = (id: string) => `/v1/marketplace/templates/${encodeURIComponent(id)}`;
  return {
    browse: (q: { q?: string; category?: TemplateCategory; kind?: TemplateKind; limit?: number; offset?: number } = {}) =>
      client.get<{ items: MarketplaceListing[]; total: number }>('/v1/marketplace/templates', { ...q, limit: q.limit ?? 24, offset: q.offset ?? 0 }),
    detail: (id: string) => client.get<MarketplaceListing & Partial<MarketplaceTemplateFull> & { purchased: boolean }>(tpl(id)),
    purchase: (teamId: string | null, id: string) =>
      client.post<{ purchaseId: string; marketplaceTemplateId: string; templateId: string; priceTokens: number; balanceAfter: number }>(`${tpl(id)}/purchase`, {}, { headers: teamHeaders(teamId) }),
    purchases: () => client.get<ItemsResponse<PurchaseView>>('/v1/marketplace/purchases'),
    // Designer
    mine: () => client.get<ItemsResponse<MarketplaceTemplateFull>>('/v1/marketplace/mine'),
    submit: (body: SubmitTemplateBody) => client.post<MarketplaceTemplateFull>('/v1/marketplace/templates', body),
    resubmit: (id: string, body: Partial<Omit<SubmitTemplateBody, 'slug'>>) => client.put<MarketplaceTemplateFull>(tpl(id), body),
    archive: (id: string) => client.delete<MarketplaceTemplateFull>(tpl(id)),
    earnings: () => client.get<{ summary: EarningsSummary; items: EarningRow[] }>('/v1/marketplace/earnings'),
    payouts: () => client.get<ItemsResponse<PayoutView>>('/v1/marketplace/payouts'),
    requestPayout: (iban: string, accountHolder: string) => client.post<PayoutView>('/v1/marketplace/payouts', { iban, accountHolder }),
    // Admin
    reviewQueue: () => client.get<ItemsResponse<MarketplaceTemplateFull>>('/v1/marketplace/review'),
    source: (id: string) => client.get<{ id: string; templateId: string; meta: unknown; sourceHtml: string | null; packageAssetId: string | null }>(`${tpl(id)}/source`),
    approve: (id: string) => client.post<MarketplaceTemplateFull>(`${tpl(id)}/approve`, {}),
    reject: (id: string, reason: string) => client.post<MarketplaceTemplateFull>(`${tpl(id)}/reject`, { reason }),
    adminPayouts: (status?: PayoutStatus) => client.get<ItemsResponse<PayoutView>>('/v1/marketplace/admin/payouts', { status }),
    processPayout: (id: string, body: { action: 'approved' | 'rejected' | 'paid'; note?: string; bankReference?: string }) =>
      client.post<PayoutView>(`/v1/marketplace/admin/payouts/${encodeURIComponent(id)}`, body),
  };
}

export type MarketplaceApi = ReturnType<typeof createMarketplaceApi>;
