import { type AnyPgColumn, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { InvoiceBuyer } from '@tadvingari/shared';
import { createdAt, pk, tstz, updatedAt } from './_common';
import { planIdEnum, userRoleEnum, userStatusEnum } from './enums';

export const users = pgTable(
  'users',
  {
    id: pk(),
    /** Canonical Iranian mobile `09xxxxxxxxx`. */
    phone: text('phone').notNull(),
    name: text('name'),
    email: text('email'),
    role: userRoleEnum('role').notNull().default('user'),
    status: userStatusEnum('status').notNull().default('active'),
    /** Cached effective personal plan (subscriptions table is authoritative). */
    plan: planIdEnum('plan').notNull().default('free'),
    avatarAssetId: uuid('avatar_asset_id'),
    /** This user's own referral code. */
    referralCode: text('referral_code'),
    referredById: uuid('referred_by_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    locale: text('locale').notNull().default('fa'),
    /** Default buyer legal info for official invoices (prefills checkout). */
    legalInfo: jsonb('legal_info').$type<InvoiceBuyer>(),
    /** Set when the user asked to delete the account; processed after a grace period. */
    deletionRequestedAt: tstz('deletion_requested_at'),
    /**
     * Opt-in (privacy policy §3.4): when set, caption corrections of this user's personal projects
     * are kept with the transcript as speech-to-text training samples. Null = no consent.
     */
    captionDataConsentAt: tstz('caption_data_consent_at'),
    lastLoginAt: tstz('last_login_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('users_phone_uq').on(t.phone),
    uniqueIndex('users_referral_code_uq').on(t.referralCode),
    index('users_created_at_idx').on(t.createdAt),
  ],
);

/** One-time login codes (stored hashed). */
export const otpCodes = pgTable(
  'otp_codes',
  {
    id: pk(),
    phone: text('phone').notNull(),
    codeHash: text('code_hash').notNull(),
    purpose: text('purpose').notNull().default('login'),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: tstz('expires_at').notNull(),
    consumedAt: tstz('consumed_at'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('otp_codes_phone_created_idx').on(t.phone, t.createdAt)],
);

/** Rotating refresh tokens (stored hashed). `familyId` groups a login session for reuse detection. */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    familyId: uuid('family_id').notNull(),
    expiresAt: tstz('expires_at').notNull(),
    revokedAt: tstz('revoked_at'),
    replacedById: uuid('replaced_by_id'),
    userAgent: text('user_agent'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('refresh_tokens_hash_uq').on(t.tokenHash),
    index('refresh_tokens_user_idx').on(t.userId),
    index('refresh_tokens_family_idx').on(t.familyId),
  ],
);
