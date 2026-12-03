import { pgEnum } from 'drizzle-orm/pg-core';
import {
  API_KEY_SCOPES,
  ASPECTS,
  ASSET_KINDS,
  ASSET_STATUSES,
  BILLING_PERIODS,
  JOB_STATUSES,
  JOB_TYPES,
  LANGUAGES,
  PLAN_IDS,
  TEAM_ROLES,
  TOKEN_LOT_SOURCES,
  USER_ROLES,
  WALLET_OWNER_TYPES,
  WALLET_TX_TYPES,
} from '@tadvingari/shared';

/*
 * Postgres enums. Values come from @tadvingari/shared so DB and code cannot drift; adding a
 * value requires a new migration (`pnpm db:generate`).
 */

export const userRoleEnum = pgEnum('user_role', USER_ROLES);
export const userStatusEnum = pgEnum('user_status', ['active', 'suspended', 'deleted']);
export const planIdEnum = pgEnum('plan_id', PLAN_IDS);
export const billingPeriodEnum = pgEnum('billing_period', BILLING_PERIODS);
export const teamRoleEnum = pgEnum('team_role', TEAM_ROLES);

/** Resource ownership: personal (user) or team. `system` only for built-in assets. */
export const ownerTypeEnum = pgEnum('owner_type', WALLET_OWNER_TYPES);
export const assetOwnerTypeEnum = pgEnum('asset_owner_type', ['user', 'team', 'system']);

export const walletTxTypeEnum = pgEnum('wallet_tx_type', WALLET_TX_TYPES);
export const tokenLotSourceEnum = pgEnum('token_lot_source', TOKEN_LOT_SOURCES);
export const reservationStatusEnum = pgEnum('reservation_status', ['active', 'settled', 'released', 'expired']);

export const subscriptionStatusEnum = pgEnum('subscription_status', ['active', 'past_due', 'canceled', 'expired']);
export const paymentStatusEnum = pgEnum('payment_status', ['pending', 'paid', 'failed', 'canceled', 'refunded']);
export const paymentPurposeEnum = pgEnum('payment_purpose', ['token_package', 'subscription', 'marketplace']);
export const buyerTypeEnum = pgEnum('buyer_type', ['individual', 'company']);

export const assetKindEnum = pgEnum('asset_kind', ASSET_KINDS);
export const assetStatusEnum = pgEnum('asset_status', ASSET_STATUSES);
export const assetSourceEnum = pgEnum('asset_source', ['upload', 'generated', 'render', 'system']);
export const aspectEnum = pgEnum('aspect', ASPECTS);
export const languageEnum = pgEnum('language', LANGUAGES);

export const jobTypeEnum = pgEnum('job_type', JOB_TYPES);
export const jobStatusEnum = pgEnum('job_status', JOB_STATUSES);

export const apiKeyScopeEnum = pgEnum('api_key_scope', API_KEY_SCOPES);

export const marketplaceStatusEnum = pgEnum('marketplace_status', ['draft', 'review', 'approved', 'rejected', 'archived']);
export const earningStatusEnum = pgEnum('earning_status', ['pending', 'available', 'paid', 'reversed']);
export const payoutStatusEnum = pgEnum('payout_status', ['requested', 'approved', 'paid', 'rejected']);

export const referralStatusEnum = pgEnum('referral_status', ['pending', 'qualified', 'rewarded', 'rejected']);
export const affiliateStatusEnum = pgEnum('affiliate_status', ['active', 'paused', 'terminated']);
export const commissionStatusEnum = pgEnum('commission_status', ['pending', 'approved', 'paid', 'reversed']);

export const musicKindEnum = pgEnum('music_kind', ['music', 'sfx']);

export const abuseTargetEnum = pgEnum('abuse_target', ['project', 'asset', 'template', 'user', 'render']);
export const abuseReasonEnum = pgEnum('abuse_reason', ['copyright', 'illegal', 'violence', 'sexual', 'hate', 'spam', 'other']);
export const abuseStatusEnum = pgEnum('abuse_status', ['open', 'reviewing', 'resolved', 'dismissed']);

export const auditActorEnum = pgEnum('audit_actor', ['user', 'admin', 'system', 'api_key']);
