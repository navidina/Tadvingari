import { bigserial, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk, tstz } from './_common';
import { abuseReasonEnum, abuseStatusEnum, abuseTargetEnum, auditActorEnum } from './enums';
import { users } from './users';

/** Content / copyright abuse reports (فرآیند گزارش تخلف). */
export const abuseReports = pgTable(
  'abuse_reports',
  {
    id: pk(),
    reporterId: uuid('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    reporterContact: text('reporter_contact'),
    targetType: abuseTargetEnum('target_type').notNull(),
    targetId: text('target_id').notNull(),
    reason: abuseReasonEnum('reason').notNull(),
    description: text('description'),
    status: abuseStatusEnum('status').notNull().default('open'),
    resolutionNote: text('resolution_note'),
    handledById: uuid('handled_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    resolvedAt: tstz('resolved_at'),
  },
  (t) => [index('abuse_reports_status_idx').on(t.status, t.createdAt), index('abuse_reports_target_idx').on(t.targetType, t.targetId)],
);

/** Security- and money-relevant actions (admin changes, key creation, payouts…). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    actorType: auditActorEnum('actor_type').notNull(),
    actorId: text('actor_id'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    meta: jsonb('meta').$type<Record<string, unknown>>(),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_log_actor_idx').on(t.actorType, t.actorId, t.createdAt), index('audit_log_target_idx').on(t.targetType, t.targetId)],
);
