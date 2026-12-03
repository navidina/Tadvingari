/* Waitlist (Phase-0 landing) and referral/affiliate endpoints. */
import type { ApiClient } from '../api';

export const WAITLIST_ROLES = ['creator', 'business', 'educator', 'agency', 'other'] as const;
export type WaitlistRole = (typeof WAITLIST_ROLES)[number];

export const WAITLIST_ROLE_LABELS_FA: Record<WaitlistRole, string> = {
  creator: 'تولیدکنندهٔ محتوا',
  business: 'فروشگاه / کسب‌وکار',
  educator: 'مدرس',
  agency: 'آژانس دیجیتال مارکتینگ',
  other: 'سایر',
};

export interface WaitlistJoinBody {
  phone?: string;
  email?: string;
  name?: string;
  role?: WaitlistRole;
  source?: string;
  utm?: Partial<Record<'utm_source' | 'utm_medium' | 'utm_campaign' | 'utm_term' | 'utm_content', string>>;
  referralCode?: string;
  note?: string;
  /** «آماده‌ام پیش‌خرید کنم» (phase-0 gate metric). */
  presale?: boolean;
}

export interface WaitlistJoinResponse {
  joined: true;
  alreadyJoined: boolean;
  position: number | null;
  positionFa: string | null;
  messageFa: string;
}

export interface ReferralInfo {
  code: string;
  link: string;
  rewards: { referrerTokens: number; refereeTokens: number; bonusExpiryDays: number };
  stats: { signups: number; pending: number; rewarded: number; tokensEarned: number };
  messageFa: string;
}

export interface RefereeView {
  id: string;
  name: string | null;
  phoneMasked: string;
  status: 'pending' | 'qualified' | 'rewarded' | 'rejected';
  rewardTokens: number;
  createdAt: string;
  rewardedAt: string | null;
}

export interface ReferralCodeCheck {
  valid: boolean;
  code: string;
  kind?: 'affiliate' | 'user';
  referrerName?: string | null;
  refereeTokens?: number;
}

export interface AffiliateView {
  id: string;
  userId: string | null;
  displayName: string;
  code: string;
  commissionPercent: number;
  commissionDays: number;
  instagramHandle: string | null;
  ibanMasked: string | null;
  status: 'active' | 'paused' | 'terminated';
  createdAt: string;
}

export interface AffiliateSummary {
  signups: number;
  payingReferees: number;
  commissions: { pendingRial: number; approvedRial: number; paidRial: number; count: number };
}

export interface AffiliateCommission {
  id: string;
  amountRial: number;
  status: string;
  createdAt: string;
  [k: string]: unknown;
}

export function createGrowthApi(client: ApiClient) {
  return {
    joinWaitlist: (body: WaitlistJoinBody) => client.post<WaitlistJoinResponse>('/v1/waitlist', body, { anonymous: true }),
    waitlistCount: () => client.get<{ count: number; countFa: string }>('/v1/waitlist/count', undefined, { anonymous: true }),
    checkReferralCode: (code: string) => client.get<ReferralCodeCheck>(`/v1/referrals/codes/${encodeURIComponent(code)}`, undefined, { anonymous: true }),
    referral: () => client.get<ReferralInfo>('/v1/referrals/me'),
    referees: () => client.get<{ items: RefereeView[] }>('/v1/referrals/me/referees', { limit: 100 }),
    affiliate: () => client.get<{ affiliate: AffiliateView; link: string; summary: AffiliateSummary; commissions: AffiliateCommission[] }>('/v1/referrals/affiliate'),
    applyAffiliate: (body: { displayName: string; instagramHandle?: string; desiredCode?: string; iban?: string }) =>
      client.post<{ affiliate: AffiliateView; messageFa: string }>('/v1/referrals/affiliate/apply', body),
    setAffiliateIban: (iban: string) => client.put<{ affiliate: AffiliateView }>('/v1/referrals/affiliate/iban', { iban }),
  };
}

export type GrowthApi = ReturnType<typeof createGrowthApi>;

/** Storage key of a referral code captured from `?ref=` (applied at signup). */
export const REFERRAL_STORAGE_KEY = 'tadv.ref';

export function rememberReferralCode(code: string): void {
  const clean = code.trim().slice(0, 32);
  if (!clean) return;
  try {
    localStorage.setItem(REFERRAL_STORAGE_KEY, JSON.stringify({ code: clean, at: Date.now() }));
  } catch {
    // storage unavailable — the code simply is not carried to signup
  }
}

/** Referral code captured in the last 30 days, if any. */
export function readReferralCode(now = Date.now()): string | null {
  try {
    const raw = localStorage.getItem(REFERRAL_STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { code?: unknown; at?: unknown };
    if (typeof v.code !== 'string' || typeof v.at !== 'number') return null;
    return now - v.at <= 30 * 86_400_000 ? v.code : null;
  } catch {
    return null;
  }
}
