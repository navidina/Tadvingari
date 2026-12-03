import { and, desc, eq, inArray, isNull, lt, schema, sql, type DbOrTx } from '@tadvingari/db';
import { AppError } from '@tadvingari/shared';
import { writeAudit } from './audit';
import { revokeAllSessions } from './sessions';

/*
 * Abuse / copyright reports (فرآیند گزارش تخلف و کپی‌رایت). Anyone may report (anonymous reports are
 * rate limited and copyright claims must leave contact info); admins move a report through
 * open → reviewing → resolved | dismissed, optionally taking the content down.
 */

export const ABUSE_TARGETS = ['project', 'asset', 'template', 'user', 'render'] as const;
export const ABUSE_REASONS = ['copyright', 'illegal', 'violence', 'sexual', 'hate', 'spam', 'other'] as const;
export const ABUSE_STATUSES = ['open', 'reviewing', 'resolved', 'dismissed'] as const;
export type AbuseTarget = (typeof ABUSE_TARGETS)[number];
export type AbuseReason = (typeof ABUSE_REASONS)[number];
export type AbuseStatus = (typeof ABUSE_STATUSES)[number];

export const ABUSE_REASON_LABELS_FA: Record<AbuseReason, string> = {
  copyright: 'نقض حق نشر (کپی‌رایت)',
  illegal: 'محتوای غیرقانونی',
  violence: 'خشونت',
  sexual: 'محتوای جنسی',
  hate: 'نفرت‌پراکنی',
  spam: 'هرزنامه / کلاهبرداری',
  other: 'سایر موارد',
};

export const ABUSE_STATUS_LABELS_FA: Record<AbuseStatus, string> = {
  open: 'ثبت‌شده',
  reviewing: 'در حال بررسی',
  resolved: 'رسیدگی‌شده',
  dismissed: 'رد شده',
};

/** Allowed status transitions. */
const TRANSITIONS: Record<AbuseStatus, AbuseStatus[]> = {
  open: ['reviewing', 'resolved', 'dismissed'],
  reviewing: ['resolved', 'dismissed', 'open'],
  resolved: ['reviewing'],
  dismissed: ['reviewing'],
};

export type AbuseReportRow = typeof schema.abuseReports.$inferSelect;

export function reportToDto(r: AbuseReportRow, opts: { admin?: boolean } = {}) {
  return {
    id: r.id,
    targetType: r.targetType,
    targetId: r.targetId,
    reason: r.reason,
    reasonLabelFa: ABUSE_REASON_LABELS_FA[r.reason],
    description: r.description,
    status: r.status,
    statusLabelFa: ABUSE_STATUS_LABELS_FA[r.status],
    resolutionNote: r.resolutionNote,
    createdAt: r.createdAt.toISOString(),
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
    ...(opts.admin ? { reporterId: r.reporterId, reporterContact: r.reporterContact, handledById: r.handledById } : {}),
  };
}

export interface SubmitReportInput {
  reporterId: string | null;
  contact: string | null;
  targetType: AbuseTarget;
  targetId: string;
  reason: AbuseReason;
  description: string | null;
  now: Date;
}

/** File a report; an identical open report from the same reporter is returned instead of duplicated. */
export async function submitReport(db: DbOrTx, input: SubmitReportInput): Promise<{ report: AbuseReportRow; duplicate: boolean }> {
  if (!input.reporterId && input.reason === 'copyright' && !input.contact) {
    throw new AppError('VALIDATION_ERROR', {
      messageFa: 'برای گزارش نقض کپی‌رایت، راه تماس (ایمیل یا موبایل) را وارد کنید.',
      details: { issues: [{ path: 'contact', message: 'required for anonymous copyright claims', code: 'custom' }] },
    });
  }
  if (input.reporterId) {
    const [dup] = await db
      .select()
      .from(schema.abuseReports)
      .where(
        and(
          eq(schema.abuseReports.reporterId, input.reporterId),
          eq(schema.abuseReports.targetType, input.targetType),
          eq(schema.abuseReports.targetId, input.targetId),
          inArray(schema.abuseReports.status, ['open', 'reviewing']),
        ),
      )
      .limit(1);
    if (dup) return { report: dup, duplicate: true };
  }
  const [row] = await db
    .insert(schema.abuseReports)
    .values({
      reporterId: input.reporterId,
      reporterContact: input.contact,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
      description: input.description,
      createdAt: input.now,
    })
    .returning();
  return { report: row!, duplicate: false };
}

export async function listReports(db: DbOrTx, filter: { status?: AbuseStatus; reason?: AbuseReason; targetType?: AbuseTarget; reporterId?: string; limit: number; before?: Date }) {
  return db
    .select()
    .from(schema.abuseReports)
    .where(
      and(
        filter.status ? eq(schema.abuseReports.status, filter.status) : undefined,
        filter.reason ? eq(schema.abuseReports.reason, filter.reason) : undefined,
        filter.targetType ? eq(schema.abuseReports.targetType, filter.targetType) : undefined,
        filter.reporterId ? eq(schema.abuseReports.reporterId, filter.reporterId) : undefined,
        filter.before ? lt(schema.abuseReports.createdAt, filter.before) : undefined,
      ),
    )
    .orderBy(desc(schema.abuseReports.createdAt))
    .limit(filter.limit);
}

export async function reportCounts(db: DbOrTx): Promise<Record<AbuseStatus, number>> {
  const rows = await db
    .select({ status: schema.abuseReports.status, n: sql<number>`count(*)::int` })
    .from(schema.abuseReports)
    .groupBy(schema.abuseReports.status);
  const out: Record<AbuseStatus, number> = { open: 0, reviewing: 0, resolved: 0, dismissed: 0 };
  for (const r of rows) out[r.status] = r.n;
  return out;
}

export type TakedownAction = 'none' | 'takedown';

/**
 * Take reported content down: soft-delete a project/asset, archive a marketplace template,
 * suspend a user (sessions revoked), or delete a render's output asset.
 */
export async function takedownTarget(db: DbOrTx, target: { type: AbuseTarget; id: string }, now: Date): Promise<{ applied: boolean; detail: string }> {
  const isUuid = /^[0-9a-f-]{36}$/i.test(target.id);
  switch (target.type) {
    case 'project': {
      if (!isUuid) return { applied: false, detail: 'invalid id' };
      const rows = await db.update(schema.projects).set({ deletedAt: now }).where(and(eq(schema.projects.id, target.id), isNull(schema.projects.deletedAt))).returning({ id: schema.projects.id });
      return { applied: rows.length > 0, detail: 'project hidden' };
    }
    case 'asset': {
      if (!isUuid) return { applied: false, detail: 'invalid id' };
      const rows = await db.update(schema.assets).set({ deletedAt: now }).where(and(eq(schema.assets.id, target.id), isNull(schema.assets.deletedAt))).returning({ id: schema.assets.id });
      return { applied: rows.length > 0, detail: 'asset hidden' };
    }
    case 'template': {
      const rows = await db
        .update(schema.marketplaceTemplates)
        .set({ status: 'archived' })
        .where(isUuid ? eq(schema.marketplaceTemplates.id, target.id) : eq(schema.marketplaceTemplates.templateId, target.id))
        .returning({ id: schema.marketplaceTemplates.id });
      return { applied: rows.length > 0, detail: 'template archived' };
    }
    case 'user': {
      if (!isUuid) return { applied: false, detail: 'invalid id' };
      const rows = await db
        .update(schema.users)
        .set({ status: 'suspended' })
        .where(and(eq(schema.users.id, target.id), eq(schema.users.status, 'active'), eq(schema.users.role, 'user')))
        .returning({ id: schema.users.id });
      if (rows.length) await revokeAllSessions(db, target.id, now);
      return { applied: rows.length > 0, detail: 'user suspended' };
    }
    case 'render': {
      if (!isUuid) return { applied: false, detail: 'invalid id' };
      const [job] = await db.select({ output: schema.jobs.output }).from(schema.jobs).where(eq(schema.jobs.id, target.id));
      const assetId = job?.output && typeof job.output.assetId === 'string' ? job.output.assetId : null;
      if (!assetId) return { applied: false, detail: 'render has no output' };
      const rows = await db.update(schema.assets).set({ deletedAt: now }).where(and(eq(schema.assets.id, assetId), isNull(schema.assets.deletedAt))).returning({ id: schema.assets.id });
      return { applied: rows.length > 0, detail: 'render output hidden' };
    }
  }
}

export async function transitionReport(
  db: DbOrTx,
  input: { id: string; adminId: string; status: AbuseStatus; note?: string | null; action?: TakedownAction; ip?: string | null; now: Date },
): Promise<{ report: AbuseReportRow; takedown: { applied: boolean; detail: string } | null }> {
  const [current] = await db.select().from(schema.abuseReports).where(eq(schema.abuseReports.id, input.id));
  if (!current) throw new AppError('NOT_FOUND', { messageFa: 'گزارش پیدا نشد.' });
  if (current.status !== input.status && !TRANSITIONS[current.status].includes(input.status)) {
    throw new AppError('CONFLICT', { messageFa: 'این تغییر وضعیت مجاز نیست.', details: { from: current.status, to: input.status } });
  }
  if (input.action === 'takedown' && input.status !== 'resolved') {
    throw new AppError('BAD_REQUEST', { messageFa: 'حذف محتوا فقط همراه با وضعیت «رسیدگی‌شده» ممکن است.' });
  }
  const final = input.status === 'resolved' || input.status === 'dismissed';
  const [report] = await db
    .update(schema.abuseReports)
    .set({
      status: input.status,
      resolutionNote: input.note ?? current.resolutionNote,
      handledById: input.adminId,
      resolvedAt: final ? input.now : null,
    })
    .where(eq(schema.abuseReports.id, input.id))
    .returning();
  let takedown: { applied: boolean; detail: string } | null = null;
  if (input.action === 'takedown') takedown = await takedownTarget(db, { type: current.targetType, id: current.targetId }, input.now);
  await writeAudit(db, {
    actorType: 'admin',
    actorId: input.adminId,
    action: 'abuse_report.transition',
    targetType: 'abuse_report',
    targetId: input.id,
    meta: { from: current.status, to: input.status, action: input.action ?? 'none', takedown, target: { type: current.targetType, id: current.targetId } },
    ip: input.ip ?? null,
  });
  return { report: report!, takedown };
}
