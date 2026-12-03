import { and, asc, eq, isNotNull, isNull, lt, ne, schema, sql, type DbOrTx } from '@tadvingari/db';
import { AppError } from '@tadvingari/shared';
import { writeAudit } from './audit';

/*
 * Account deletion (حذف حساب): the user files a request; after a grace period
 * (ACCOUNT_DELETION_GRACE_DAYS) `processAccountDeletions` anonymizes the account: personal data is
 * cleared, the phone is replaced by a tombstone (so the number can sign up again), sessions are
 * revoked, personal projects/assets are soft-deleted and team memberships are removed (owned teams
 * are handed to the most senior remaining member, or soft-deleted when empty). Financial records
 * (payments, invoices, ledger) are kept for legal retention.
 */

export const ACCOUNT_DELETION_GRACE_DAYS = 14;

/** Teams the user owns that still have other members (ownership must be transferred first). */
export async function ownedTeamsWithMembers(db: DbOrTx, userId: string): Promise<{ id: string; name: string; members: number }[]> {
  const rows = await db
    .select({ id: schema.teams.id, name: schema.teams.name, members: sql<number>`count(${schema.teamMembers.userId})::int` })
    .from(schema.teams)
    .innerJoin(schema.teamMembers, eq(schema.teamMembers.teamId, schema.teams.id))
    .where(and(eq(schema.teams.ownerId, userId), isNull(schema.teams.deletedAt)))
    .groupBy(schema.teams.id);
  return rows.filter((r) => r.members > 1);
}

export async function requestAccountDeletion(db: DbOrTx, input: { userId: string; reason?: string | null; ip?: string | null; now: Date }): Promise<{ requestedAt: Date; scheduledFor: Date }> {
  const blocking = await ownedTeamsWithMembers(db, input.userId);
  if (blocking.length) {
    throw new AppError('CONFLICT', {
      messageFa: 'شما مالک تیمی هستید که اعضای دیگری دارد؛ ابتدا مالکیت تیم را منتقل کنید.',
      details: { teams: blocking },
    });
  }
  const [row] = await db
    .update(schema.users)
    .set({ deletionRequestedAt: sql`coalesce(${schema.users.deletionRequestedAt}, ${input.now})` })
    .where(and(eq(schema.users.id, input.userId), ne(schema.users.status, 'deleted')))
    .returning({ requestedAt: schema.users.deletionRequestedAt });
  if (!row?.requestedAt) throw new AppError('NOT_FOUND');
  await writeAudit(db, { actorType: 'user', actorId: input.userId, action: 'account.deletion_requested', targetType: 'user', targetId: input.userId, meta: { reason: input.reason ?? null }, ip: input.ip });
  return { requestedAt: row.requestedAt, scheduledFor: new Date(row.requestedAt.getTime() + ACCOUNT_DELETION_GRACE_DAYS * 86_400_000) };
}

export async function cancelAccountDeletion(db: DbOrTx, input: { userId: string; ip?: string | null }): Promise<boolean> {
  const rows = await db
    .update(schema.users)
    .set({ deletionRequestedAt: null })
    .where(and(eq(schema.users.id, input.userId), isNotNull(schema.users.deletionRequestedAt), ne(schema.users.status, 'deleted')))
    .returning({ id: schema.users.id });
  if (rows.length) await writeAudit(db, { actorType: 'user', actorId: input.userId, action: 'account.deletion_canceled', targetType: 'user', targetId: input.userId, ip: input.ip });
  return rows.length > 0;
}

/** Anonymize one account now (admin action or due request). */
export async function anonymizeAccount(db: DbOrTx, userId: string, now: Date, actor: { type: 'system' | 'admin'; id?: string | null } = { type: 'system' }): Promise<void> {
  await db.transaction(async (tx) => {
    const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, userId)).for('update');
    if (!user || user.status === 'deleted') return;

    // Owned teams: hand over to the most senior admin/member, or close the team when alone.
    const owned = await tx.select({ id: schema.teams.id }).from(schema.teams).where(and(eq(schema.teams.ownerId, userId), isNull(schema.teams.deletedAt)));
    for (const team of owned) {
      const [heir] = await tx
        .select({ userId: schema.teamMembers.userId })
        .from(schema.teamMembers)
        .where(and(eq(schema.teamMembers.teamId, team.id), ne(schema.teamMembers.userId, userId)))
        .orderBy(sql`CASE ${schema.teamMembers.role} WHEN 'admin' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END`, asc(schema.teamMembers.createdAt))
        .limit(1);
      if (heir) {
        await tx.update(schema.teams).set({ ownerId: heir.userId }).where(eq(schema.teams.id, team.id));
        await tx
          .update(schema.teamMembers)
          .set({ role: 'owner' })
          .where(and(eq(schema.teamMembers.teamId, team.id), eq(schema.teamMembers.userId, heir.userId)));
      } else {
        await tx.update(schema.teams).set({ deletedAt: now }).where(eq(schema.teams.id, team.id));
      }
    }
    await tx.delete(schema.teamMembers).where(eq(schema.teamMembers.userId, userId));
    await tx
      .update(schema.refreshTokens)
      .set({ revokedAt: now })
      .where(and(eq(schema.refreshTokens.userId, userId), isNull(schema.refreshTokens.revokedAt)));
    await tx
      .update(schema.projects)
      .set({ deletedAt: now })
      .where(and(eq(schema.projects.userId, userId), eq(schema.projects.ownerType, 'user'), isNull(schema.projects.deletedAt)));
    await tx
      .update(schema.assets)
      .set({ deletedAt: now })
      .where(and(eq(schema.assets.userId, userId), eq(schema.assets.ownerType, 'user'), isNull(schema.assets.deletedAt)));
    await tx
      .update(schema.users)
      .set({
        phone: `deleted:${user.id}`,
        name: null,
        email: null,
        avatarAssetId: null,
        legalInfo: null,
        referralCode: null,
        status: 'deleted',
        role: 'user',
      })
      .where(eq(schema.users.id, userId));
    await writeAudit(tx, { actorType: actor.type, actorId: actor.id ?? null, action: 'account.anonymized', targetType: 'user', targetId: userId, meta: { requestedAt: user.deletionRequestedAt?.toISOString() ?? null } });
  });
}

/** Anonymize accounts whose deletion request is older than the grace period. Idempotent. */
export async function processAccountDeletions(db: DbOrTx, now: Date = new Date(), graceDays = ACCOUNT_DELETION_GRACE_DAYS): Promise<string[]> {
  const cutoff = new Date(now.getTime() - graceDays * 86_400_000);
  const due = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(isNotNull(schema.users.deletionRequestedAt), lt(schema.users.deletionRequestedAt, cutoff), ne(schema.users.status, 'deleted')))
    .limit(500);
  for (const u of due) await anonymizeAccount(db, u.id, now);
  return due.map((u) => u.id);
}
