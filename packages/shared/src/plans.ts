import { z } from 'zod';
import type { Quality } from './media';

/*
 * Subscription plans. Entitlements are product constants; **prices are config** — the values
 * here are only the seed defaults (DB table `plans` is authoritative at runtime).
 */

export const PLAN_IDS = ['free', 'pro', 'business'] as const;
export type PlanId = (typeof PLAN_IDS)[number];
export const planIdSchema = z.enum(PLAN_IDS);

export const BILLING_PERIODS = ['monthly', 'yearly'] as const;
export type BillingPeriod = (typeof BILLING_PERIODS)[number];
export const billingPeriodSchema = z.enum(BILLING_PERIODS);

export interface PlanEntitlements {
  maxQuality: Quality;
  watermark: boolean;
  /** Server render minutes per (Jalali) month. */
  renderMinutesPerMonth: number;
  /** Tokens granted each month; expire at the end of that month. */
  monthlyTokens: number;
  premiumTemplates: boolean;
  priorityQueue: boolean;
  /** Max duration of a single uploaded source video (seconds). */
  maxUploadSeconds: number;
  maxUploadBytes: number;
  /** Total storage quota (bytes). */
  storageBytes: number;
  teams: boolean;
  maxTeamMembers: number;
  brandKit: boolean;
  apiAccess: boolean;
  sharedWallet: boolean;
  /** Days of version history retained. */
  versionHistoryDays: number;
}

export interface PlanDef {
  id: PlanId;
  nameFa: string;
  descriptionFa: string;
  featuresFa: string[];
  entitlements: PlanEntitlements;
  /** Seed default prices (Rial). */
  defaultPriceRial: Record<BillingPeriod, number>;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const PLANS: Record<PlanId, PlanDef> = {
  free: {
    id: 'free',
    nameFa: 'رایگان',
    descriptionFa: 'برای همه؛ تدوین نامحدود و خروجی ۷۲۰p با واترمارک',
    featuresFa: [
      'تدوین نامحدود',
      'خروجی ۷۲۰p با واترمارک',
      '۳۰ دقیقه رندر در ماه',
      '۱۰ توکن هدیه در ماه',
      'آپلود ویدیو تا ۳ دقیقه',
    ],
    entitlements: {
      maxQuality: '720p',
      watermark: true,
      renderMinutesPerMonth: 30,
      monthlyTokens: 10,
      premiumTemplates: false,
      priorityQueue: false,
      maxUploadSeconds: 3 * 60,
      maxUploadBytes: 300 * MB,
      storageBytes: 2 * GB,
      teams: false,
      maxTeamMembers: 1,
      brandKit: false,
      apiAccess: false,
      sharedWallet: false,
      versionHistoryDays: 7,
    },
    defaultPriceRial: { monthly: 0, yearly: 0 },
  },
  pro: {
    id: 'pro',
    nameFa: 'حرفه‌ای',
    descriptionFa: 'برای تولیدکنندگان محتوا؛ ۱۰۸۰p بدون واترمارک و بستهٔ توکن ماهانه',
    featuresFa: [
      'خروجی ۱۰۸۰p بدون واترمارک',
      '۲۰۰ توکن در ماه',
      'قالب‌های ویژه',
      'صف رندر سریع',
      '۳۰۰ دقیقه رندر در ماه',
      'آپلود ویدیو تا ۶۰ دقیقه',
    ],
    entitlements: {
      maxQuality: '1080p',
      watermark: false,
      renderMinutesPerMonth: 300,
      monthlyTokens: 200,
      premiumTemplates: true,
      priorityQueue: true,
      maxUploadSeconds: 60 * 60,
      maxUploadBytes: 4 * GB,
      storageBytes: 50 * GB,
      teams: false,
      maxTeamMembers: 1,
      brandKit: false,
      apiAccess: false,
      sharedWallet: false,
      versionHistoryDays: 90,
    },
    defaultPriceRial: { monthly: 2_990_000, yearly: 29_900_000 },
  },
  business: {
    id: 'business',
    nameFa: 'کسب‌وکار',
    descriptionFa: 'برای فروشگاه‌ها و آژانس‌ها؛ فضای تیمی، کیت برند، API و کیف‌پول مشترک',
    featuresFa: [
      'همهٔ امکانات حرفه‌ای',
      '۱۰۰۰ توکن در ماه',
      'فضای تیمی تا ۱۰ نفر',
      'کیت برند',
      'API رندر',
      'کیف‌پول مشترک تیم',
      '۱۰۰۰ دقیقه رندر در ماه',
    ],
    entitlements: {
      maxQuality: '1080p',
      watermark: false,
      renderMinutesPerMonth: 1000,
      monthlyTokens: 1000,
      premiumTemplates: true,
      priorityQueue: true,
      maxUploadSeconds: 2 * 60 * 60,
      maxUploadBytes: 8 * GB,
      storageBytes: 500 * GB,
      teams: true,
      maxTeamMembers: 10,
      brandKit: true,
      apiAccess: true,
      sharedWallet: true,
      versionHistoryDays: 365,
    },
    defaultPriceRial: { monthly: 9_900_000, yearly: 99_000_000 },
  },
};

export function getPlan(id: PlanId): PlanDef {
  return PLANS[id];
}

export function planEntitlements(id: PlanId): PlanEntitlements {
  return PLANS[id].entitlements;
}

/** Order used for upgrade/downgrade comparisons. */
export function planRank(id: PlanId): number {
  return PLAN_IDS.indexOf(id);
}

/** True if `plan` is at least `min` (e.g. planAtLeast('business','pro') === true). */
export function planAtLeast(plan: PlanId, min: PlanId): boolean {
  return planRank(plan) >= planRank(min);
}
