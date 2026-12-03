import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { PlanEntitlements } from '@tadvingari/shared';
import { createdAt, pk, tstz, updatedAt } from './_common';
import {
  billingPeriodEnum,
  buyerTypeEnum,
  ownerTypeEnum,
  paymentPurposeEnum,
  paymentStatusEnum,
  planIdEnum,
  reservationStatusEnum,
  subscriptionStatusEnum,
  tokenLotSourceEnum,
  walletTxTypeEnum,
} from './enums';
import { teams } from './teams';
import { users } from './users';

/*
 * Token wallet. Balances are a cache of the ledger: never change `balance`/`reserved` without
 * inserting a `wallet_transactions` row in the same DB transaction.
 *   balance  = sum of remaining tokens in non-expired lots
 *   reserved = sum of active reservations (available = balance − reserved)
 */
export const wallets = pgTable(
  'wallets',
  {
    id: pk(),
    ownerType: ownerTypeEnum('owner_type').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    balance: integer('balance').notNull().default(0),
    reserved: integer('reserved').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('wallets_user_uq').on(t.userId),
    uniqueIndex('wallets_team_uq').on(t.teamId),
    check(
      'wallets_owner_ck',
      sql`(${t.ownerType} = 'user' AND ${t.userId} IS NOT NULL AND ${t.teamId} IS NULL) OR (${t.ownerType} = 'team' AND ${t.teamId} IS NOT NULL AND ${t.userId} IS NULL)`,
    ),
    check('wallets_balance_ck', sql`${t.balance} >= 0 AND ${t.reserved} >= 0 AND ${t.reserved} <= ${t.balance}`),
  ],
);

/**
 * Token lots/buckets: each credit creates a lot; debits consume lots ordered by
 * `expires_at NULLS LAST, created_at` so expiring tokens are spent first.
 */
export const tokenLots = pgTable(
  'token_lots',
  {
    id: pk(),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'cascade' }),
    source: tokenLotSourceEnum('source').notNull(),
    amount: integer('amount').notNull(),
    remaining: integer('remaining').notNull(),
    expiresAt: tstz('expires_at'),
    /** Set when an expiry sweep zeroed this lot. */
    expiredAt: tstz('expired_at'),
    refType: text('ref_type'),
    refId: text('ref_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('token_lots_wallet_expiry_idx').on(t.walletId, t.expiresAt),
    index('token_lots_expiry_idx').on(t.expiresAt).where(sql`${t.remaining} > 0`),
    check('token_lots_amount_ck', sql`${t.amount} >= 0 AND ${t.remaining} >= 0 AND ${t.remaining} <= ${t.amount}`),
  ],
);

/** Tokens held for a running job until settle (charge) or release (refund). */
export const tokenReservations = pgTable(
  'token_reservations',
  {
    id: pk(),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'cascade' }),
    amount: integer('amount').notNull(),
    status: reservationStatusEnum('status').notNull().default('active'),
    /** Token op key (see shared TOKEN_OPS). */
    op: text('op').notNull(),
    jobId: uuid('job_id'),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    settledAmount: integer('settled_amount'),
    /** Lots consumed on settle: [{ lotId, amount }]. */
    allocations: jsonb('allocations').$type<{ lotId: string; amount: number }[]>(),
    expiresAt: tstz('expires_at'),
    createdAt: createdAt(),
    settledAt: tstz('settled_at'),
    releasedAt: tstz('released_at'),
  },
  (t) => [
    index('token_reservations_wallet_status_idx').on(t.walletId, t.status),
    index('token_reservations_job_idx').on(t.jobId),
    check('token_reservations_amount_ck', sql`${t.amount} > 0`),
  ],
);

/**
 * Append-only ledger. `amount` is the signed change to `balance` (credits > 0, debits < 0);
 * for `reserve`/`release` rows, `amount` is 0 and `reserved_delta` carries the change.
 */
export const walletTransactions = pgTable(
  'wallet_transactions',
  {
    id: pk(),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'cascade' }),
    type: walletTxTypeEnum('type').notNull(),
    amount: integer('amount').notNull(),
    reservedDelta: integer('reserved_delta').notNull().default(0),
    balanceAfter: integer('balance_after').notNull(),
    reservedAfter: integer('reserved_after').notNull().default(0),
    lotId: uuid('lot_id').references(() => tokenLots.id, { onDelete: 'set null' }),
    reservationId: uuid('reservation_id').references(() => tokenReservations.id, { onDelete: 'set null' }),
    refType: text('ref_type'),
    refId: text('ref_id'),
    expiresAt: tstz('expires_at'),
    descriptionFa: text('description_fa'),
    meta: jsonb('meta').$type<Record<string, unknown>>(),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('wallet_transactions_wallet_created_idx').on(t.walletId, t.createdAt),
    index('wallet_transactions_ref_idx').on(t.refType, t.refId),
    /** Idempotent credits/debits: one ledger row per (wallet, meta.idempotencyKey). */
    uniqueIndex('wallet_transactions_idempotency_uq')
      .on(t.walletId, sql`(${t.meta} ->> 'idempotencyKey')`)
      .where(sql`(${t.meta} ->> 'idempotencyKey') IS NOT NULL`),
  ],
);

export const tokenPackages = pgTable('token_packages', {
  id: text('id').primaryKey(),
  nameFa: text('name_fa').notNull(),
  tokens: integer('tokens').notNull(),
  discountPercent: numeric('discount_percent', { precision: 5, scale: 2, mode: 'number' }).notNull().default(0),
  /** Price at seed/admin time. Recomputed by admin when pricing_config changes. */
  priceRial: bigint('price_rial', { mode: 'number' }).notNull(),
  expiresInDays: integer('expires_in_days').notNull().default(365),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const plans = pgTable('plans', {
  id: planIdEnum('id').primaryKey(),
  nameFa: text('name_fa').notNull(),
  descriptionFa: text('description_fa').notNull().default(''),
  featuresFa: jsonb('features_fa').$type<string[]>().notNull().default([]),
  priceMonthlyRial: bigint('price_monthly_rial', { mode: 'number' }).notNull(),
  priceYearlyRial: bigint('price_yearly_rial', { mode: 'number' }).notNull(),
  monthlyTokens: integer('monthly_tokens').notNull(),
  entitlements: jsonb('entitlements').$type<PlanEntitlements>().notNull(),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  updatedAt: updatedAt(),
});

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: pk(),
    ownerType: ownerTypeEnum('owner_type').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    planId: planIdEnum('plan_id').notNull(),
    period: billingPeriodEnum('period').notNull().default('monthly'),
    status: subscriptionStatusEnum('status').notNull().default('active'),
    currentPeriodStart: tstz('current_period_start').notNull(),
    currentPeriodEnd: tstz('current_period_end').notNull(),
    cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
    /** Last time the monthly token grant was issued for this subscription. */
    lastGrantAt: tstz('last_grant_at'),
    lastPaymentId: uuid('last_payment_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    canceledAt: tstz('canceled_at'),
  },
  (t) => [
    index('subscriptions_user_idx').on(t.userId, t.status),
    index('subscriptions_team_idx').on(t.teamId, t.status),
    index('subscriptions_period_end_idx').on(t.currentPeriodEnd),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: pk(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    walletId: uuid('wallet_id').references(() => wallets.id, { onDelete: 'set null' }),
    purpose: paymentPurposeEnum('purpose').notNull(),
    gateway: text('gateway').notNull(),
    /** Gateway transaction token (Zarinpal `authority`). */
    authority: text('authority'),
    /** Bank reference id after successful verification. */
    refId: text('ref_id'),
    cardPanMasked: text('card_pan_masked'),
    amountRial: bigint('amount_rial', { mode: 'number' }).notNull(),
    status: paymentStatusEnum('status').notNull().default('pending'),
    descriptionFa: text('description_fa'),
    /** Raw gateway request/response payloads (for disputes). */
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    /** Purpose details: { packageId } | { planId, period } | { templateId }. */
    meta: jsonb('meta').$type<Record<string, unknown>>(),
    invoiceId: uuid('invoice_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    paidAt: tstz('paid_at'),
  },
  (t) => [
    uniqueIndex('payments_gateway_authority_uq').on(t.gateway, t.authority),
    index('payments_user_idx').on(t.userId, t.createdAt),
    index('payments_status_idx').on(t.status),
  ],
);

/** Per fiscal-year counter for gap-free sequential invoice numbers. */
export const invoiceCounters = pgTable('invoice_counters', {
  fiscalYear: integer('fiscal_year').primaryKey(),
  lastSeq: integer('last_seq').notNull().default(0),
});

export interface InvoiceItem {
  descriptionFa: string;
  quantity: number;
  unitPriceRial: number;
  totalRial: number;
}

/** Official invoices (فاکتور رسمی). Number format `<jalaliYear>-<seq zero-padded 6>`. */
export const invoices = pgTable(
  'invoices',
  {
    id: pk(),
    number: text('number').notNull(),
    fiscalYear: integer('fiscal_year').notNull(),
    seq: integer('seq').notNull(),
    paymentId: uuid('payment_id').references(() => payments.id, { onDelete: 'restrict' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    buyerType: buyerTypeEnum('buyer_type').notNull().default('individual'),
    buyerName: text('buyer_name'),
    buyerNationalId: text('buyer_national_id'),
    buyerEconomicCode: text('buyer_economic_code'),
    buyerPostalCode: text('buyer_postal_code'),
    buyerAddress: text('buyer_address'),
    buyerPhone: text('buyer_phone'),
    /** Snapshot of seller legal info at issue time. */
    seller: jsonb('seller').$type<Record<string, string | null>>().notNull(),
    items: jsonb('items').$type<InvoiceItem[]>().notNull(),
    subtotalRial: bigint('subtotal_rial', { mode: 'number' }).notNull(),
    vatPercent: numeric('vat_percent', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    vatRial: bigint('vat_rial', { mode: 'number' }).notNull(),
    totalRial: bigint('total_rial', { mode: 'number' }).notNull(),
    issuedAt: tstz('issued_at').notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('invoices_number_uq').on(t.number),
    uniqueIndex('invoices_year_seq_uq').on(t.fiscalYear, t.seq),
    uniqueIndex('invoices_payment_uq').on(t.paymentId),
    index('invoices_user_idx').on(t.userId),
  ],
);

/**
 * Runtime pricing knobs. Keys used by billing:
 *   fx_rate_rial_per_usd (number), fx_buffer (number), margin (number), token_cost_usd (number),
 *   op_costs (OpCostOverrides), provider_usd_costs (Record<string, number>), vat_percent (number).
 */
export const pricingConfig = pgTable('pricing_config', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  description: text('description'),
  updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: updatedAt(),
});

export const pricingConfigHistory = pgTable(
  'pricing_config_history',
  {
    id: serial('id').primaryKey(),
    key: text('key').notNull(),
    value: jsonb('value').$type<unknown>().notNull(),
    previousValue: jsonb('previous_value').$type<unknown>(),
    changedById: uuid('changed_by_id').references(() => users.id, { onDelete: 'set null' }),
    changedAt: tstz('changed_at').notNull().defaultNow(),
  },
  (t) => [index('pricing_config_history_key_idx').on(t.key, t.changedAt)],
);

/** Server render minutes used per user per Jalali month (`period` = '1405-10'). */
export const renderUsage = pgTable(
  'render_usage',
  {
    id: pk(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    period: text('period').notNull(),
    secondsUsed: integer('seconds_used').notNull().default(0),
    renders: integer('renders').notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('render_usage_user_period_uq').on(t.userId, t.period)],
);
