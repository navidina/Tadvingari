import { bigint, bigserial, boolean, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk, tstz, updatedAt } from './_common';
import { affiliateStatusEnum, commissionStatusEnum, referralStatusEnum } from './enums';
import { users } from './users';
import { payments } from './billing';

/** Influencer / partner affiliate accounts (همکاری در فروش). */
export const affiliates = pgTable(
  'affiliates',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    code: text('code').notNull(),
    /** Commission on referred users' payments, percent. */
    commissionPercent: numeric('commission_percent', { precision: 5, scale: 2, mode: 'number' }).notNull().default(20),
    /** Commission window after signup, in days. */
    commissionDays: integer('commission_days').notNull().default(365),
    instagramHandle: text('instagram_handle'),
    iban: text('iban'),
    status: affiliateStatusEnum('status').notNull().default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('affiliates_user_uq').on(t.userId), uniqueIndex('affiliates_code_uq').on(t.code)],
);

/** One row per referred signup. */
export const referrals = pgTable(
  'referrals',
  {
    id: pk(),
    code: text('code').notNull(),
    referrerId: uuid('referrer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    refereeId: uuid('referee_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    affiliateId: uuid('affiliate_id').references(() => affiliates.id, { onDelete: 'set null' }),
    status: referralStatusEnum('status').notNull().default('pending'),
    referrerRewardTokens: integer('referrer_reward_tokens').notNull().default(0),
    refereeRewardTokens: integer('referee_reward_tokens').notNull().default(0),
    qualifiedAt: tstz('qualified_at'),
    rewardedAt: tstz('rewarded_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('referrals_referee_uq').on(t.refereeId), index('referrals_referrer_idx').on(t.referrerId)],
);

export const affiliateCommissions = pgTable(
  'affiliate_commissions',
  {
    id: pk(),
    affiliateId: uuid('affiliate_id')
      .notNull()
      .references(() => affiliates.id, { onDelete: 'cascade' }),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id, { onDelete: 'cascade' }),
    amountRial: bigint('amount_rial', { mode: 'number' }).notNull(),
    status: commissionStatusEnum('status').notNull().default('pending'),
    paidAt: tstz('paid_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('affiliate_commissions_payment_uq').on(t.affiliateId, t.paymentId)],
);

/** Phase-0 landing page waitlist. */
export const waitlistEntries = pgTable(
  'waitlist_entries',
  {
    id: pk(),
    phone: text('phone'),
    email: text('email'),
    name: text('name'),
    /** creator | business | educator | agency | other */
    role: text('role'),
    source: text('source'),
    utm: jsonb('utm').$type<Record<string, string>>(),
    referralCode: text('referral_code'),
    note: text('note'),
    /** Ticked «آماده‌ام پیش‌خرید کنم» on the landing form (phase-0 gate: 10 ready to pre-buy). */
    presale: boolean('presale').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('waitlist_entries_phone_uq').on(t.phone), uniqueIndex('waitlist_entries_email_uq').on(t.email), index('waitlist_entries_created_idx').on(t.createdAt)],
);

/** Product analytics events for KPIs (see shared ANALYTICS_EVENTS). */
export const analyticsEvents = pgTable(
  'analytics_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    anonymousId: text('anonymous_id'),
    event: text('event').notNull(),
    props: jsonb('props').$type<Record<string, unknown>>(),
    ts: tstz('ts').notNull().defaultNow(),
  },
  (t) => [index('analytics_events_event_ts_idx').on(t.event, t.ts), index('analytics_events_user_ts_idx').on(t.userId, t.ts)],
);
