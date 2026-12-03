/* Admin console endpoints (`/v1/admin/*`, admin role re-checked by the API). */
import type { JobStatus, JobType, PlanId, TokenPackageDto } from '@tadvingari/shared';
import type { ApiClient } from '../api';

export interface WeeklyExportRow {
  weekStart: string;
  exportedVideos: number;
  exportedInApp: number;
  exportedViaApi: number;
  renderJobs: number;
  exportingUsers: number;
}

export interface RetentionCohort {
  cohortWeek: string;
  signups: number;
  retainedWeek2: number;
  week2RetentionPct: number;
}

export interface KpiReport {
  asOf: string;
  currentWeekStart: string;
  weeklyExportedVideos: { series: WeeklyExportRow[]; lastCompleteWeek: WeeklyExportRow | null; currentWeek: WeeklyExportRow | null };
  wau: number;
  wauWeekly: { weekStart: string; activeUsers: number }[];
  week2Retention: { cohorts: RetentionCohort[]; latest: RetentionCohort | null };
  payingUsers: { payingUsers: number; wau: number; payingPctOfWau: number | null };
  aiGrossMargin: {
    margin: number;
    revenueRial: number;
    costRial: number;
    jobs: number;
    tokensCharged: number;
    providerCostUsd: number;
    target: number;
    meetsTarget: boolean;
    byType: { type: string; jobs: number; tokensCharged: number; providerCostUsd: number; revenueRial: number; costRial: number; margin: number; meetsTarget: boolean }[];
    cash: { revenueRial: number; providerCostRial: number; cashGrossMargin: number | null };
  };
  businessCustomers: { businessCustomers: number; apiActiveTeams: number };
  waitlist: { waitlistEntries: number; waitlistLast7d: number; registeredUsers: number; waitlistConverted: number; presaleIntent: number; bySource: { source: string; entries: number; last7d: number }[] };
  activationFunnel30d: { signups: number; uploaded: number; transcribed: number; exported: number; exportedFirstDay: number };
  targets: Record<string, Record<'phase0' | 'phase1' | 'phase2' | 'phase3', number | string | null>>;
}

export interface TokenPricing {
  pricePerTokenRial: number;
  fxRate: number;
  fxBuffer: number;
  margin: number;
  costUsdPerToken: number;
}

export interface PricingConfigKey {
  key: string;
  labelFa: string;
  value: unknown;
  affectsTokenPrice: boolean;
}

export interface PricingHistoryRow {
  id: number;
  key: string;
  value: unknown;
  previousValue: unknown;
  changedById: string | null;
  changedAt: string;
}

/** Monthly review cadence (roadmap: «نرخ‌ها ماهانه بازبینی شوند»). */
export interface PricingReviewStatus {
  lastReviewedAt: string | null;
  daysSince: number | null;
  intervalDays: number;
  due: boolean;
  dueAt: string | null;
  opsBelowTarget: string[];
}

export interface PricingReview {
  pricing: TokenPricing;
  target: number;
  review: PricingReviewStatus;
  breakEvenTokenPriceRial: number;
  ops: { op: string; tokensPerUnit: number; providerUsdPerUnit: number; revenueRialPerUnit: number; costRialPerUnit: number; margin: number; meetsTarget: boolean; minTokensForTarget: number }[];
  packages: TokenPackageDto[];
}

export interface AdminUserRow {
  id: string;
  phone: string;
  name: string | null;
  email: string | null;
  role: 'user' | 'admin';
  status: 'active' | 'suspended' | 'deleted';
  plan: PlanId;
  referralCode: string | null;
  tokens: { balance: number; reserved: number } | null;
  deletionRequestedAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AdminUserDetail {
  user: AdminUserRow & { referredById: string | null; legalInfo: unknown };
  wallet: { id: string; balance: number; reserved: number; available: number; bySource: Record<string, number> };
  teams: { id: string; name: string; role: string; plan: PlanId }[];
  payments: { count: number; totalRial: number };
  recentJobs: { id: string; type: JobType; status: JobStatus; tokensCharged: number; createdAt: string }[];
}

export type AbuseStatus = 'open' | 'reviewing' | 'resolved' | 'dismissed';

export interface AbuseReportView {
  id: string;
  targetType: 'project' | 'asset' | 'template' | 'user' | 'render';
  targetId: string;
  reason: string;
  reasonLabelFa: string;
  description: string | null;
  status: AbuseStatus;
  statusLabelFa: string;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  reporterId?: string | null;
  reporterContact?: string | null;
  handledById?: string | null;
}

export interface JobsOverview {
  windowHours: number;
  from: string;
  to: string;
  byType: {
    type: JobType;
    queued: number;
    running: number;
    awaitingConfirmation: number;
    succeeded: number;
    failed: number;
    canceled: number;
    avgDurationSec: number | null;
    avgWaitSec: number | null;
    tokensCharged: number;
    providerCostUsd: number;
    failureRate: number | null;
  }[];
  failureRate: number | null;
  backlog: { queued: number; running: number; oldestQueuedAt: string | null; oldestQueuedAgeSec: number | null };
  recentFailures: { id: string; type: JobType; error: { code?: string; messageFa?: string; message?: string } | null; userId: string | null; teamId: string | null; attempts: number; finishedAt: string | null }[];
}

export interface AdminJobRow {
  id: string;
  type: JobType;
  status: JobStatus;
  progress: number;
  userId: string | null;
  teamId: string | null;
  apiKeyId: string | null;
  tokensReserved: number;
  tokensCharged: number;
  provider: string | null;
  providerCostUsd: number | null;
  attempts: number;
  error: { code?: string; messageFa?: string; message?: string } | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface AdminSummary {
  users: { total: number; suspended: number; newToday: number };
  teams: number;
  reports: Record<string, number>;
  jobs: { queued: number; running: number; oldestQueuedAt: string | null; oldestQueuedAgeSec: number | null };
}

export function createAdminApi(client: ApiClient) {
  return {
    summary: () => client.get<AdminSummary>('/v1/admin/summary'),
    kpis: () => client.get<KpiReport>('/v1/admin/kpis'),
    pricing: () => client.get<{ tokenPricing: TokenPricing; keys: PricingConfigKey[] }>('/v1/admin/pricing'),
    setPricing: (key: string, value: unknown) => client.put<{ key: string; value: unknown; tokenPricing: TokenPricing; packagesRepriced: number }>(`/v1/admin/pricing/${encodeURIComponent(key)}`, { value }),
    pricingHistory: (key?: string) => client.get<{ items: PricingHistoryRow[] }>('/v1/admin/pricing/history', { key, limit: 50 }),
    pricingReview: () => client.get<PricingReview>('/v1/billing/admin/pricing-review'),
    acknowledgePricingReview: (note?: string) => client.post<{ review: PricingReviewStatus }>('/v1/billing/admin/pricing-review/ack', note ? { note } : {}),
    users: (q: { q?: string; status?: string; role?: string; plan?: string; before?: string; limit?: number } = {}) =>
      client.get<{ items: AdminUserRow[]; nextBefore: string | null }>('/v1/admin/users', { ...q, limit: q.limit ?? 30 }),
    user: (id: string) => client.get<AdminUserDetail>(`/v1/admin/users/${encodeURIComponent(id)}`),
    updateUser: (id: string, body: { status?: 'active' | 'suspended'; role?: 'user' | 'admin'; plan?: PlanId }) => client.patch<AdminUserDetail>(`/v1/admin/users/${encodeURIComponent(id)}`, body),
    adjustTokens: (id: string, body: { amount: number; reason: string; expiresInDays?: number; idempotencyKey?: string }) =>
      client.post<{ walletId: string; transactionId: string | null; duplicate: boolean; balance: number; available: number }>(`/v1/admin/users/${encodeURIComponent(id)}/tokens`, body),
    reports: (q: { status?: AbuseStatus } = {}) => client.get<{ items: AbuseReportView[]; counts: Record<string, number> }>('/v1/admin/reports', q),
    transitionReport: (id: string, body: { status: AbuseStatus; note?: string; action?: 'none' | 'takedown' }) =>
      client.post<{ report: AbuseReportView; takedown: unknown }>(`/v1/admin/reports/${encodeURIComponent(id)}/transition`, body),
    jobsOverview: (hours = 24) => client.get<JobsOverview>('/v1/admin/jobs/overview', { hours }),
    jobs: (q: { status?: JobStatus; type?: JobType; limit?: number } = {}) => client.get<{ items: AdminJobRow[] }>('/v1/admin/jobs', { ...q, limit: q.limit ?? 50 }),
  };
}

export type AdminApi = ReturnType<typeof createAdminApi>;
