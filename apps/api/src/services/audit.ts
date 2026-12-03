import type { FastifyRequest } from 'fastify';
import type {} from '../types'; // FastifyRequest.user / .apiKey augmentation
import { schema, type DbOrTx } from '@tadvingari/db';

/*
 * Append-only audit trail (`audit_log`) for security- and money-relevant actions: logins with
 * refresh-token reuse, admin changes, API key creation, team role changes, token adjustments…
 */

export type AuditActor = 'user' | 'admin' | 'system' | 'api_key';

export interface AuditEntry {
  actorType: AuditActor;
  actorId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  meta?: Record<string, unknown> | null;
  ip?: string | null;
}

export async function writeAudit(db: DbOrTx, entry: AuditEntry): Promise<void> {
  await db.insert(schema.auditLog).values({
    actorType: entry.actorType,
    actorId: entry.actorId ?? null,
    action: entry.action,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    meta: entry.meta ?? null,
    ip: entry.ip ?? null,
  });
}

/** Audit entry for the signed-in user (admin actor when the user is an admin acting as admin). */
export function auditFromRequest(req: FastifyRequest, entry: Omit<AuditEntry, 'actorType' | 'actorId' | 'ip'> & { actorType?: AuditActor }): AuditEntry {
  const actorType: AuditActor = entry.actorType ?? (req.apiKey ? 'api_key' : req.user?.role === 'admin' ? 'admin' : 'user');
  return { ...entry, actorType, actorId: req.apiKey?.id ?? req.user?.id ?? null, ip: req.ip };
}
