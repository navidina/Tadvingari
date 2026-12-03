import { index, integer, jsonb, numeric, pgTable, real, text, uuid } from 'drizzle-orm/pg-core';
import type { ApiErrorBody } from '@tadvingari/shared';
import { createdAt, pk, tstz, updatedAt } from './_common';
import { jobStatusEnum, jobTypeEnum } from './enums';
import { projects } from './media';
import { teams } from './teams';
import { users } from './users';
import { tokenReservations, wallets } from './billing';

/**
 * Background jobs (one row per BullMQ job; BullMQ job id = this id).
 * `input` matches shared `jobInputSchemas[type]`, `output` matches `JobOutputMap[type]`.
 */
export const jobs = pgTable(
  'jobs',
  {
    id: pk(),
    type: jobTypeEnum('type').notNull(),
    status: jobStatusEnum('status').notNull().default('queued'),
    /** 0..100 */
    progress: real('progress').notNull().default(0),
    queue: text('queue').notNull(),
    priority: integer('priority').notNull().default(0),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    walletId: uuid('wallet_id').references(() => wallets.id, { onDelete: 'set null' }),
    apiKeyId: uuid('api_key_id'),
    input: jsonb('input').$type<Record<string, unknown>>().notNull(),
    output: jsonb('output').$type<Record<string, unknown>>(),
    error: jsonb('error').$type<ApiErrorBody>(),
    reservationId: uuid('reservation_id').references(() => tokenReservations.id, { onDelete: 'set null' }),
    tokensReserved: integer('tokens_reserved').notNull().default(0),
    tokensCharged: integer('tokens_charged').notNull().default(0),
    provider: text('provider'),
    providerCostUsd: numeric('provider_cost_usd', { precision: 12, scale: 6, mode: 'number' }),
    attempts: integer('attempts').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    startedAt: tstz('started_at'),
    finishedAt: tstz('finished_at'),
  },
  (t) => [
    index('jobs_user_created_idx').on(t.userId, t.createdAt),
    index('jobs_team_created_idx').on(t.teamId, t.createdAt),
    index('jobs_project_idx').on(t.projectId, t.createdAt),
    index('jobs_status_idx').on(t.status, t.createdAt),
  ],
);
