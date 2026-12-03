import { bigint, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { TemplateMeta } from '@tadvingari/shared';
import { createdAt, pk, tstz, updatedAt } from './_common';
import { earningStatusEnum, marketplaceStatusEnum, payoutStatusEnum } from './enums';
import { assets } from './media';
import { teams } from './teams';
import { users } from './users';
import { wallets } from './billing';

/** Author-submitted templates sold for tokens. */
export const marketplaceTemplates = pgTable(
  'marketplace_templates',
  {
    id: pk(),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** Registry id exposed to the editor, e.g. `mp.<slug>`. */
    templateId: text('template_id').notNull(),
    meta: jsonb('meta').$type<TemplateMeta>().notNull(),
    /** Packaged template source (zip of html/css/js + assets). */
    packageAssetId: uuid('package_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    /** Inline template source for simple single-file templates. */
    sourceHtml: text('source_html'),
    previewAssetId: uuid('preview_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    priceTokens: integer('price_tokens').notNull().default(0),
    /** Author share of each sale, percent. */
    authorSharePercent: numeric('author_share_percent', { precision: 5, scale: 2, mode: 'number' }).notNull().default(70),
    status: marketplaceStatusEnum('status').notNull().default('draft'),
    rejectionReason: text('rejection_reason'),
    reviewedById: uuid('reviewed_by_id').references(() => users.id, { onDelete: 'set null' }),
    salesCount: integer('sales_count').notNull().default(0),
    revenueTokens: integer('revenue_tokens').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    publishedAt: tstz('published_at'),
  },
  (t) => [
    uniqueIndex('marketplace_templates_template_id_uq').on(t.templateId),
    index('marketplace_templates_author_idx').on(t.authorId),
    index('marketplace_templates_status_idx').on(t.status),
  ],
);

export const templatePurchases = pgTable(
  'template_purchases',
  {
    id: pk(),
    marketplaceTemplateId: uuid('marketplace_template_id')
      .notNull()
      .references(() => marketplaceTemplates.id, { onDelete: 'restrict' }),
    buyerId: uuid('buyer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    walletId: uuid('wallet_id').references(() => wallets.id, { onDelete: 'set null' }),
    priceTokens: integer('price_tokens').notNull(),
    authorShareTokens: integer('author_share_tokens').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('template_purchases_buyer_uq').on(t.marketplaceTemplateId, t.buyerId)],
);

/** Author revenue per sale; converted to Rial at the payout rate when it becomes available. */
export const authorEarnings = pgTable(
  'author_earnings',
  {
    id: pk(),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purchaseId: uuid('purchase_id').references(() => templatePurchases.id, { onDelete: 'set null' }),
    marketplaceTemplateId: uuid('marketplace_template_id').references(() => marketplaceTemplates.id, { onDelete: 'set null' }),
    amountTokens: integer('amount_tokens').notNull(),
    amountRial: bigint('amount_rial', { mode: 'number' }).notNull(),
    status: earningStatusEnum('status').notNull().default('pending'),
    payoutRequestId: uuid('payout_request_id'),
    availableAt: tstz('available_at'),
    createdAt: createdAt(),
  },
  (t) => [index('author_earnings_author_status_idx').on(t.authorId, t.status)],
);

export const payoutRequests = pgTable(
  'payout_requests',
  {
    id: pk(),
    authorId: uuid('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amountRial: bigint('amount_rial', { mode: 'number' }).notNull(),
    /** IBAN (شبا) `IR` + 24 digits. */
    iban: text('iban').notNull(),
    accountHolder: text('account_holder').notNull(),
    status: payoutStatusEnum('status').notNull().default('requested'),
    adminNote: text('admin_note'),
    processedById: uuid('processed_by_id').references(() => users.id, { onDelete: 'set null' }),
    processedAt: tstz('processed_at'),
    bankReference: text('bank_reference'),
    meta: jsonb('meta').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('payout_requests_author_idx').on(t.authorId), index('payout_requests_status_idx').on(t.status)],
);
