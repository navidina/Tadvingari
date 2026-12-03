import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WalletOwner } from '@tadvingari/billing';
import { and, eq, isNull, schema, type DbOrTx } from '@tadvingari/db';
import { AppError, isUuid, TEAM_ROLE_LABELS_FA, teamCan, teamRoleAtLeast, type TeamPermission, type TeamRole } from '@tadvingari/shared';

/*
 * Owner context of a request: the signed-in user acting either personally or on behalf of a team.
 *
 *   const ctx = await resolveOwnerContext(req, { minRole: 'editor' });
 *   ctx.teamId   // null in personal context
 *   ctx.owner    // WalletOwner for @tadvingari/billing ({ type: 'user', userId } | { type: 'team', teamId })
 *
 * Team context is selected by the `X-Team-Id` header (or `teamId` in the query string / JSON body).
 * Membership is always checked against the DB (soft-deleted teams are ignored), and the member's
 * role must be at least `minRole` and/or allow `permission` (see `teamCan` in @tadvingari/shared).
 */

export const TEAM_HEADER = 'x-team-id';

export interface OwnerContext {
  userId: string;
  /** Team id in team context, else null. */
  teamId: string | null;
  /** Role of the user in the team (team context only). */
  teamRole: TeamRole | null;
  /** Wallet / resource owner. */
  owner: WalletOwner;
  ownerType: 'user' | 'team';
}

export interface ResolveOwnerContextOptions {
  /** Minimum team role required in team context (default: 'viewer' = any member). */
  minRole?: TeamRole;
  /** Team permission required in team context (checked in addition to `minRole`). */
  permission?: TeamPermission;
  /** Require team context (400 when no team was selected). */
  requireTeam?: boolean;
  /** Explicit team id (e.g. from a route param) instead of header/query/body. */
  teamId?: string | null;
}

/** Team id selected by the request: `X-Team-Id` header, then `?teamId=`, then body `teamId`. */
export function pickTeamId(req: FastifyRequest): string | undefined {
  const header = req.headers[TEAM_HEADER];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  if (fromHeader && fromHeader.trim()) return fromHeader.trim();
  const q = req.query as Record<string, unknown> | undefined;
  if (q && typeof q.teamId === 'string' && q.teamId.trim()) return q.teamId.trim();
  const b = req.body as Record<string, unknown> | undefined;
  if (b && typeof b === 'object' && !Array.isArray(b) && typeof b.teamId === 'string' && b.teamId.trim()) return b.teamId.trim();
  return undefined;
}

/** Role of `userId` in a live (not deleted) team, or null when not a member. */
export async function getTeamRole(db: DbOrTx, teamId: string, userId: string): Promise<TeamRole | null> {
  if (!isUuid(teamId)) return null;
  const [row] = await db
    .select({ role: schema.teamMembers.role })
    .from(schema.teamMembers)
    .innerJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
    .where(and(eq(schema.teamMembers.teamId, teamId), eq(schema.teamMembers.userId, userId), isNull(schema.teams.deletedAt)))
    .limit(1);
  return row?.role ?? null;
}

/**
 * Throws FORBIDDEN unless `userId` is a member of `teamId` with at least `minRole` (and the
 * optional `permission`). Returns the member's role.
 */
export async function assertTeamRole(
  db: DbOrTx,
  teamId: string,
  userId: string,
  opts: { minRole?: TeamRole; permission?: TeamPermission } = {},
): Promise<TeamRole> {
  const role = await getTeamRole(db, teamId, userId);
  if (!role) throw new AppError('FORBIDDEN', { messageFa: 'شما عضو این تیم نیستید.', details: { teamId } });
  const minRole = opts.minRole ?? 'viewer';
  if (!teamRoleAtLeast(role, minRole)) {
    throw new AppError('FORBIDDEN', {
      messageFa: `برای این کار نقش «${TEAM_ROLE_LABELS_FA[minRole]}» یا بالاتر لازم است.`,
      details: { role, requiredRole: minRole },
    });
  }
  if (opts.permission && !teamCan(role, opts.permission)) {
    throw new AppError('FORBIDDEN', { messageFa: 'نقش شما در تیم اجازهٔ این کار را نمی‌دهد.', details: { role, permission: opts.permission } });
  }
  return role;
}

/**
 * Resolve who a request acts for. Requires `req.user` (use after `app.requireUser`).
 * Personal context unless a team is selected; in team context the membership/role is verified.
 */
export async function resolveOwnerContext(req: FastifyRequest, opts: ResolveOwnerContextOptions = {}): Promise<OwnerContext> {
  const user = req.user;
  if (!user) throw new AppError('UNAUTHORIZED');
  const app: FastifyInstance = req.server;
  const teamId = opts.teamId !== undefined ? opts.teamId : (pickTeamId(req) ?? null);
  if (!teamId) {
    if (opts.requireTeam) {
      throw new AppError('BAD_REQUEST', { messageFa: 'ابتدا تیم موردنظر را انتخاب کنید.', details: { header: 'X-Team-Id' } });
    }
    return { userId: user.id, teamId: null, teamRole: null, owner: { type: 'user', userId: user.id }, ownerType: 'user' };
  }
  const role = await assertTeamRole(app.db, teamId, user.id, { minRole: opts.minRole, permission: opts.permission });
  return { userId: user.id, teamId, teamRole: role, owner: { type: 'team', teamId }, ownerType: 'team' };
}
