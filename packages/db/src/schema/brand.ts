import { sql } from 'drizzle-orm';
import { boolean, index, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { ApiKeyScope } from '@tadvingari/shared';
import { createdAt, pk, tstz, updatedAt } from './_common';
import { ownerTypeEnum } from './enums';
import { assets } from './media';
import { teams } from './teams';
import { users } from './users';

export interface BrandFonts {
  heading?: { family: string; assetId?: string | null };
  body?: { family: string; assetId?: string | null };
}

/** Brand kit: logo, palette and fonts applied consistently across a business's videos. */
export const brandKits = pgTable(
  'brand_kits',
  {
    id: pk(),
    ownerType: ownerTypeEnum('owner_type').notNull().default('team'),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    logoAssetId: uuid('logo_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    /** Ordered palette: [primary, secondary, accent, ...] css colors. */
    colors: jsonb('colors').$type<string[]>().notNull().default([]),
    fonts: jsonb('fonts').$type<BrandFonts>().notNull().default({}),
    introTemplateId: text('intro_template_id'),
    outroTemplateId: text('outro_template_id'),
    /** Logo watermark corner for brand overlay: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | null. */
    logoPosition: text('logo_position'),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('brand_kits_team_idx').on(t.teamId), index('brand_kits_user_idx').on(t.userId)],
);

/** Business render API keys. Only the SHA-256 hash is stored; `prefix` is shown in UI. */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: pk(),
    teamId: uuid('team_id')
      .notNull()
      .references(() => teams.id, { onDelete: 'cascade' }),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    scopes: text('scopes').array().$type<ApiKeyScope[]>().notNull().default(sql`'{}'::text[]`),
    lastUsedAt: tstz('last_used_at'),
    expiresAt: tstz('expires_at'),
    revokedAt: tstz('revoked_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('api_keys_hash_uq').on(t.keyHash), index('api_keys_team_idx').on(t.teamId)],
);
