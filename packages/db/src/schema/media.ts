import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { CaptionCorrection, CaptionSegment, ProjectDoc } from '@tadvingari/shared';
import { createdAt, pk, tstz, updatedAt } from './_common';
import {
  aspectEnum,
  assetKindEnum,
  assetOwnerTypeEnum,
  assetSourceEnum,
  assetStatusEnum,
  languageEnum,
  musicKindEnum,
  ownerTypeEnum,
} from './enums';
import { teams } from './teams';
import { users } from './users';

export const assets = pgTable(
  'assets',
  {
    id: pk(),
    ownerType: assetOwnerTypeEnum('owner_type').notNull().default('user'),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    kind: assetKindEnum('kind').notNull(),
    status: assetStatusEnum('status').notNull().default('pending'),
    source: assetSourceEnum('source').notNull().default('upload'),
    /** Object storage key, e.g. `u/<userId>/assets/<assetId>/original.mp4`. */
    storageKey: text('storage_key').notNull(),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull().default(0),
    durationSec: doublePrecision('duration_sec'),
    width: integer('width'),
    height: integer('height'),
    fps: real('fps'),
    hasAudio: boolean('has_audio'),
    thumbnailKey: text('thumbnail_key'),
    /** Probe output, generator info, etc. */
    meta: jsonb('meta').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: tstz('deleted_at'),
  },
  (t) => [
    uniqueIndex('assets_storage_key_uq').on(t.storageKey),
    index('assets_user_idx').on(t.userId, t.createdAt),
    index('assets_team_idx').on(t.teamId, t.createdAt),
  ],
);

export const projects = pgTable(
  'projects',
  {
    id: pk(),
    ownerType: ownerTypeEnum('owner_type').notNull().default('user'),
    /** Creator; owner when ownerType = 'user'. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    aspect: aspectEnum('aspect').notNull().default('9:16'),
    currentVersionId: uuid('current_version_id').references((): AnyPgColumn => projectVersions.id, {
      onDelete: 'set null',
    }),
    thumbnailAssetId: uuid('thumbnail_asset_id').references(() => assets.id, { onDelete: 'set null' }),
    durationSec: doublePrecision('duration_sec').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: tstz('deleted_at'),
  },
  (t) => [
    index('projects_user_updated_idx').on(t.userId, t.updatedAt),
    index('projects_team_updated_idx').on(t.teamId, t.updatedAt),
  ],
);

export const projectVersions = pgTable(
  'project_versions',
  {
    id: pk(),
    projectId: uuid('project_id')
      .notNull()
      .references((): AnyPgColumn => projects.id, { onDelete: 'cascade' }),
    doc: jsonb('doc').$type<ProjectDoc>().notNull(),
    label: text('label'),
    autosave: boolean('autosave').notNull().default(true),
    createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('project_versions_project_created_idx').on(t.projectId, t.createdAt)],
);

export const transcripts = pgTable(
  'transcripts',
  {
    id: pk(),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    jobId: uuid('job_id'),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    language: languageEnum('language').notNull().default('fa'),
    provider: text('provider').notNull(),
    segments: jsonb('segments').$type<CaptionSegment[]>().notNull(),
    text: text('text').notNull(),
    durationSec: doublePrecision('duration_sec'),
    wordCount: integer('word_count').notNull().default(0),
    avgConfidence: real('avg_confidence'),
    /** True when the user edited and consented to use corrections for model improvement. */
    correctionConsent: boolean('correction_consent').notNull().default(false),
    /** User corrections of this transcript (media time), kept only while `correctionConsent`. */
    corrections: jsonb('corrections').$type<CaptionCorrection[]>(),
    correctedWords: integer('corrected_words').notNull().default(0),
    correctedAt: tstz('corrected_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('transcripts_asset_idx').on(t.assetId),
    index('transcripts_project_idx').on(t.projectId),
    index('transcripts_corrected_idx').on(t.correctedAt).where(sql`${t.correctionConsent}`),
  ],
);

/** Royalty-free music & sound effects library. */
export const musicTracks = pgTable(
  'music_tracks',
  {
    id: pk(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    titleFa: text('title_fa'),
    artist: text('artist').notNull(),
    kind: musicKindEnum('kind').notNull().default('music'),
    /** Licence name, e.g. 'CC0-1.0', 'Pixabay', 'Tadvingari-Original'. */
    license: text('license').notNull(),
    licenseUrl: text('license_url'),
    attribution: text('attribution'),
    /** Audio asset (owner_type = system). Null until the file is ingested. */
    assetId: uuid('asset_id').references(() => assets.id, { onDelete: 'set null' }),
    mood: text('mood'),
    genre: text('genre'),
    bpm: integer('bpm'),
    durationSec: doublePrecision('duration_sec'),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    premium: boolean('premium').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('music_tracks_slug_uq').on(t.slug), index('music_tracks_kind_mood_idx').on(t.kind, t.mood)],
);
