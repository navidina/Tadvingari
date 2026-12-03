import { getEffectivePlan, getOrCreateWallet } from '@tadvingari/billing';
import { and, asc, desc, eq, gt, isNull, schema, sql, type DbOrTx } from '@tadvingari/db';
import { AppError, maskPhone, normalizeIranMobile, TEAM_ROLE_LABELS_FA, toPersianDigits, type PlanId, type TeamRole } from '@tadvingari/shared';
import { randomToken, sha256 } from '../lib/crypto';

/*
 * Teams (business plan): owner/admin/editor/viewer roles, phone invites with single-use tokens,
 * member management, ownership transfer, shared wallet (owner type 'team' in @tadvingari/billing).
 * Capacity = the team's effective plan `maxTeamMembers` (members + pending invites).
 */

export const MAX_OWNED_TEAMS = 5;
export const INVITE_TTL_DAYS = 7;

export type TeamRow = typeof schema.teams.$inferSelect;
export type InviteRow = typeof schema.teamInvites.$inferSelect;

export async function getLiveTeam(db: DbOrTx, teamId: string): Promise<TeamRow> {
  const [team] = await db.select().from(schema.teams).where(and(eq(schema.teams.id, teamId), isNull(schema.teams.deletedAt)));
  if (!team) throw new AppError('NOT_FOUND', { messageFa: 'تیم پیدا نشد.' });
  return team;
}

export async function createTeam(db: DbOrTx, input: { ownerId: string; name: string; now: Date }): Promise<TeamRow> {
  const [owned] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.teams)
    .where(and(eq(schema.teams.ownerId, input.ownerId), isNull(schema.teams.deletedAt)));
  if ((owned?.n ?? 0) >= MAX_OWNED_TEAMS) {
    throw new AppError('CONFLICT', { messageFa: `حداکثر ${toPersianDigits(MAX_OWNED_TEAMS)} تیم می‌توانید بسازید.`, details: { max: MAX_OWNED_TEAMS } });
  }
  return db.transaction(async (tx) => {
    const [team] = await tx.insert(schema.teams).values({ name: input.name, ownerId: input.ownerId, createdAt: input.now }).returning();
    await tx.insert(schema.teamMembers).values({ teamId: team!.id, userId: input.ownerId, role: 'owner', createdAt: input.now });
    await getOrCreateWallet(tx, { type: 'team', teamId: team!.id });
    return team!;
  });
}

export interface TeamMemberDto {
  userId: string;
  name: string | null;
  phoneMasked: string;
  role: TeamRole;
  roleLabelFa: string;
  joinedAt: string;
}

export async function listMembers(db: DbOrTx, teamId: string): Promise<TeamMemberDto[]> {
  const rows = await db
    .select({ m: schema.teamMembers, name: schema.users.name, phone: schema.users.phone })
    .from(schema.teamMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.teamMembers.userId))
    .where(eq(schema.teamMembers.teamId, teamId))
    .orderBy(sql`CASE ${schema.teamMembers.role} WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'editor' THEN 2 ELSE 3 END`, asc(schema.teamMembers.createdAt));
  return rows.map(({ m, name, phone }) => ({
    userId: m.userId,
    name,
    phoneMasked: maskPhone(phone),
    role: m.role,
    roleLabelFa: TEAM_ROLE_LABELS_FA[m.role],
    joinedAt: m.createdAt.toISOString(),
  }));
}

export interface InviteDto {
  id: string;
  teamId: string;
  phoneMasked: string;
  role: TeamRole;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: string;
  createdAt: string;
}

export function inviteStatus(inv: InviteRow, now: Date): InviteDto['status'] {
  if (inv.acceptedAt) return 'accepted';
  if (inv.revokedAt) return 'revoked';
  if (inv.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'pending';
}

export function inviteToDto(inv: InviteRow, now: Date): InviteDto {
  return {
    id: inv.id,
    teamId: inv.teamId,
    phoneMasked: maskPhone(inv.phone),
    role: inv.role,
    status: inviteStatus(inv, now),
    expiresAt: inv.expiresAt.toISOString(),
    createdAt: inv.createdAt.toISOString(),
  };
}

export async function listPendingInvites(db: DbOrTx, teamId: string, now: Date): Promise<InviteRow[]> {
  return db
    .select()
    .from(schema.teamInvites)
    .where(and(eq(schema.teamInvites.teamId, teamId), isNull(schema.teamInvites.acceptedAt), isNull(schema.teamInvites.revokedAt), gt(schema.teamInvites.expiresAt, now)))
    .orderBy(desc(schema.teamInvites.createdAt));
}

export interface TeamCapacity {
  plan: PlanId;
  teamsEnabled: boolean;
  maxMembers: number;
  members: number;
  pendingInvites: number;
}

export async function teamCapacity(db: DbOrTx, team: TeamRow, now: Date): Promise<TeamCapacity> {
  const eff = await getEffectivePlan(db, { userId: team.ownerId, teamId: team.id }, now);
  const [m] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.teamMembers).where(eq(schema.teamMembers.teamId, team.id));
  const pending = await listPendingInvites(db, team.id, now);
  return { plan: eff.plan, teamsEnabled: eff.entitlements.teams, maxMembers: eff.entitlements.maxTeamMembers, members: m?.n ?? 0, pendingInvites: pending.length };
}

/** Which roles `actor` may grant / manage. Owners manage everyone; admins manage editors and viewers. */
export function canManageRole(actor: TeamRole, target: TeamRole): boolean {
  if (target === 'owner') return false;
  if (actor === 'owner') return true;
  return actor === 'admin' && (target === 'editor' || target === 'viewer');
}

export interface CreatedInvite {
  invite: InviteRow;
  token: string;
}

export async function createInvite(
  db: DbOrTx,
  input: { team: TeamRow; inviterId: string; inviterRole: TeamRole; phone: string; role: Exclude<TeamRole, 'owner'>; now: Date },
): Promise<CreatedInvite> {
  const phone = normalizeIranMobile(input.phone);
  if (!phone) throw new AppError('INVALID_PHONE');
  if (!canManageRole(input.inviterRole, input.role)) {
    throw new AppError('FORBIDDEN', { messageFa: `شما نمی‌توانید عضوی با نقش «${TEAM_ROLE_LABELS_FA[input.role]}» دعوت کنید.` });
  }
  const cap = await teamCapacity(db, input.team, input.now);
  if (!cap.teamsEnabled) {
    throw new AppError('PLAN_REQUIRED', { messageFa: 'برای دعوت هم‌تیمی، پلن کسب‌وکار را برای تیم فعال کنید.', details: { requiredPlan: 'business' } });
  }
  const [existingMember] = await db
    .select({ userId: schema.teamMembers.userId })
    .from(schema.teamMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.teamMembers.userId))
    .where(and(eq(schema.teamMembers.teamId, input.team.id), eq(schema.users.phone, phone)));
  if (existingMember) throw new AppError('ALREADY_EXISTS', { messageFa: 'این شماره از قبل عضو تیم است.' });

  return db.transaction(async (tx) => {
    // Re-inviting the same phone replaces its pending invite (does not use extra capacity).
    const replaced = await tx
      .update(schema.teamInvites)
      .set({ revokedAt: input.now })
      .where(
        and(
          eq(schema.teamInvites.teamId, input.team.id),
          eq(schema.teamInvites.phone, phone),
          isNull(schema.teamInvites.acceptedAt),
          isNull(schema.teamInvites.revokedAt),
          gt(schema.teamInvites.expiresAt, input.now),
        ),
      )
      .returning({ id: schema.teamInvites.id });
    if (cap.members + cap.pendingInvites - replaced.length >= cap.maxMembers) {
      throw new AppError('TEAM_MEMBER_LIMIT', { details: { maxMembers: cap.maxMembers, members: cap.members, pendingInvites: cap.pendingInvites } });
    }
    const token = randomToken(24);
    const [invite] = await tx
      .insert(schema.teamInvites)
      .values({
        teamId: input.team.id,
        phone,
        role: input.role,
        tokenHash: sha256(token),
        invitedById: input.inviterId,
        expiresAt: new Date(input.now.getTime() + INVITE_TTL_DAYS * 86_400_000),
        createdAt: input.now,
      })
      .returning();
    return { invite: invite!, token };
  });
}

/**
 * Accept an invite by token (link) or id (in-app list). The invite must be addressed to the
 * signed-in user's phone, pending and unexpired; capacity is re-checked.
 */
export async function acceptInvite(db: DbOrTx, input: { token?: string; inviteId?: string; userId: string; userPhone: string; now: Date }): Promise<{ team: TeamRow; role: TeamRole }> {
  const where = input.token ? eq(schema.teamInvites.tokenHash, sha256(input.token)) : input.inviteId ? eq(schema.teamInvites.id, input.inviteId) : undefined;
  if (!where) throw new AppError('VALIDATION_ERROR', { messageFa: 'کد دعوت لازم است.' });
  return db.transaction(async (tx) => {
    const [inv] = await tx.select().from(schema.teamInvites).where(where).for('update');
    if (!inv || inv.phone !== input.userPhone) throw new AppError('NOT_FOUND', { messageFa: 'دعوت‌نامه پیدا نشد یا برای شمارهٔ شما نیست.' });
    const status = inviteStatus(inv, input.now);
    if (status === 'accepted') throw new AppError('CONFLICT', { messageFa: 'این دعوت‌نامه قبلاً پذیرفته شده است.' });
    if (status === 'revoked') throw new AppError('CONFLICT', { messageFa: 'این دعوت‌نامه لغو شده است.' });
    if (status === 'expired') throw new AppError('CONFLICT', { messageFa: 'مهلت این دعوت‌نامه تمام شده است؛ دعوت جدید بخواهید.' });
    const team = await getLiveTeam(tx, inv.teamId);
    const [already] = await tx
      .select({ role: schema.teamMembers.role })
      .from(schema.teamMembers)
      .where(and(eq(schema.teamMembers.teamId, team.id), eq(schema.teamMembers.userId, input.userId)));
    if (!already) {
      const cap = await teamCapacity(tx, team, input.now);
      // The invite itself is counted as pending; accepting converts it into a member.
      if (!cap.teamsEnabled || cap.members >= cap.maxMembers) throw new AppError('TEAM_MEMBER_LIMIT', { details: { maxMembers: cap.maxMembers, members: cap.members } });
      await tx.insert(schema.teamMembers).values({ teamId: team.id, userId: input.userId, role: inv.role, invitedById: inv.invitedById, createdAt: input.now });
    }
    await tx.update(schema.teamInvites).set({ acceptedAt: input.now, acceptedById: input.userId }).where(eq(schema.teamInvites.id, inv.id));
    return { team, role: already?.role ?? inv.role };
  });
}

/** Pending invites addressed to a phone (shown to the invitee in-app). */
export async function invitesForPhone(db: DbOrTx, phone: string, now: Date) {
  const rows = await db
    .select({ inv: schema.teamInvites, teamName: schema.teams.name })
    .from(schema.teamInvites)
    .innerJoin(schema.teams, eq(schema.teams.id, schema.teamInvites.teamId))
    .where(
      and(
        eq(schema.teamInvites.phone, phone),
        isNull(schema.teamInvites.acceptedAt),
        isNull(schema.teamInvites.revokedAt),
        gt(schema.teamInvites.expiresAt, now),
        isNull(schema.teams.deletedAt),
      ),
    )
    .orderBy(desc(schema.teamInvites.createdAt));
  return rows.map(({ inv, teamName }) => ({ ...inviteToDto(inv, now), teamName, roleLabelFa: TEAM_ROLE_LABELS_FA[inv.role] }));
}

export async function changeMemberRole(db: DbOrTx, input: { teamId: string; actorRole: TeamRole; targetUserId: string; role: Exclude<TeamRole, 'owner'> }): Promise<TeamRole> {
  const [target] = await db
    .select({ role: schema.teamMembers.role })
    .from(schema.teamMembers)
    .where(and(eq(schema.teamMembers.teamId, input.teamId), eq(schema.teamMembers.userId, input.targetUserId)));
  if (!target) throw new AppError('NOT_FOUND', { messageFa: 'این کاربر عضو تیم نیست.' });
  if (!canManageRole(input.actorRole, target.role) || !canManageRole(input.actorRole, input.role)) {
    throw new AppError('FORBIDDEN', { messageFa: 'شما اجازهٔ تغییر نقش این عضو را ندارید.' });
  }
  await db
    .update(schema.teamMembers)
    .set({ role: input.role })
    .where(and(eq(schema.teamMembers.teamId, input.teamId), eq(schema.teamMembers.userId, input.targetUserId)));
  return target.role;
}

/** Remove a member (admins remove editors/viewers; owner removes anyone but themselves; anyone but the owner may leave). */
export async function removeMember(db: DbOrTx, input: { teamId: string; actorId: string; actorRole: TeamRole; targetUserId: string }): Promise<TeamRole> {
  const [target] = await db
    .select({ role: schema.teamMembers.role })
    .from(schema.teamMembers)
    .where(and(eq(schema.teamMembers.teamId, input.teamId), eq(schema.teamMembers.userId, input.targetUserId)));
  if (!target) throw new AppError('NOT_FOUND', { messageFa: 'این کاربر عضو تیم نیست.' });
  const self = input.actorId === input.targetUserId;
  if (target.role === 'owner') {
    throw new AppError('CONFLICT', { messageFa: self ? 'مالک تیم نمی‌تواند تیم را ترک کند؛ ابتدا مالکیت را منتقل کنید.' : 'مالک تیم را نمی‌توان حذف کرد.' });
  }
  if (!self && !canManageRole(input.actorRole, target.role)) throw new AppError('FORBIDDEN', { messageFa: 'شما اجازهٔ حذف این عضو را ندارید.' });
  await db.delete(schema.teamMembers).where(and(eq(schema.teamMembers.teamId, input.teamId), eq(schema.teamMembers.userId, input.targetUserId)));
  return target.role;
}

export async function transferOwnership(db: DbOrTx, input: { teamId: string; ownerId: string; newOwnerId: string }): Promise<void> {
  if (input.ownerId === input.newOwnerId) throw new AppError('BAD_REQUEST', { messageFa: 'شما هم‌اکنون مالک تیم هستید.' });
  await db.transaction(async (tx) => {
    const [target] = await tx
      .select({ role: schema.teamMembers.role })
      .from(schema.teamMembers)
      .where(and(eq(schema.teamMembers.teamId, input.teamId), eq(schema.teamMembers.userId, input.newOwnerId)))
      .for('update');
    if (!target) throw new AppError('NOT_FOUND', { messageFa: 'مالک جدید باید عضو تیم باشد.' });
    await tx.update(schema.teams).set({ ownerId: input.newOwnerId }).where(eq(schema.teams.id, input.teamId));
    await tx.update(schema.teamMembers).set({ role: 'owner' }).where(and(eq(schema.teamMembers.teamId, input.teamId), eq(schema.teamMembers.userId, input.newOwnerId)));
    await tx.update(schema.teamMembers).set({ role: 'admin' }).where(and(eq(schema.teamMembers.teamId, input.teamId), eq(schema.teamMembers.userId, input.ownerId)));
  });
}

/** Soft-delete a team: hides it, cancels pending invites and revokes its API keys. */
export async function deleteTeam(db: DbOrTx, input: { teamId: string; now: Date }): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(schema.teams).set({ deletedAt: input.now }).where(eq(schema.teams.id, input.teamId));
    await tx
      .update(schema.teamInvites)
      .set({ revokedAt: input.now })
      .where(and(eq(schema.teamInvites.teamId, input.teamId), isNull(schema.teamInvites.acceptedAt), isNull(schema.teamInvites.revokedAt)));
    await tx.update(schema.apiKeys).set({ revokedAt: input.now }).where(and(eq(schema.apiKeys.teamId, input.teamId), isNull(schema.apiKeys.revokedAt)));
  });
}

