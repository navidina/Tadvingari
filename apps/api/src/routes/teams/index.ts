import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { ensureMonthlyGrants, getBalance, getOrCreateWallet } from '@tadvingari/billing';
import { and, eq, isNull, schema } from '@tadvingari/db';
import { AppError, iranMobileSchema, TEAM_ROLE_LABELS_FA, teamRoleAtLeast, type OkResponse, type TeamDto } from '@tadvingari/shared';
import { trackSafe } from '../../lib/analytics';
import { assertTeamRole } from '../../lib/context';
import { validate } from '../../lib/validate';
import { listUserTeams, requireActiveUser } from '../../services/accounts';
import { auditFromRequest, writeAudit } from '../../services/audit';
import {
  acceptInvite,
  changeMemberRole,
  createInvite,
  createTeam,
  deleteTeam,
  getLiveTeam,
  inviteToDto,
  invitesForPhone,
  listMembers,
  listPendingInvites,
  removeMember,
  teamCapacity,
  transferOwnership,
} from '../../services/teams';

const teamName = z.string().trim().min(2).max(80);
const teamParams = z.object({ id: z.uuid() });
const memberParams = z.object({ id: z.uuid(), userId: z.uuid() });
const inviteParams = z.object({ id: z.uuid(), inviteId: z.uuid() });
const inviteIdParams = z.object({ inviteId: z.uuid() });
const invitableRole = z.enum(['admin', 'editor', 'viewer']);

/**
 * Route area `teams` — teams, members, roles, phone invites, ownership and the shared wallet
 * (business plan). Mounted at `/v1/teams`. Other areas select a team with `X-Team-Id`
 * (see `resolveOwnerContext` in src/lib/context.ts).
 */
const teamsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'teams' }));

  async function teamDto(teamId: string, userId: string): Promise<TeamDto> {
    const dto = (await listUserTeams(app.db, userId)).find((t) => t.id === teamId);
    if (!dto) throw new AppError('NOT_FOUND', { messageFa: 'تیم پیدا نشد.' });
    return dto;
  }

  app.get('/', { preHandler: app.requireUser }, async (req) => ({ items: await listUserTeams(app.db, req.user!.id) }));

  app.post('/', { preHandler: app.requireUser, config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req, reply) => {
    const { body } = validate(req, { body: z.object({ name: teamName }) });
    await requireActiveUser(app.db, req.user!.id);
    const team = await createTeam(app.db, { ownerId: req.user!.id, name: body.name, now: app.now() });
    await writeAudit(app.db, auditFromRequest(req, { action: 'team.created', targetType: 'team', targetId: team.id, meta: { name: team.name } }));
    await trackSafe(app.db, req.user!.id, 'team_created', { teamId: team.id }, { onError: (err) => req.log.warn({ err }, 'track failed') });
    return reply.status(201).send({ team: await teamDto(team.id, req.user!.id) });
  });

  // --- Invites addressed to me -----------------------------------------------------------------

  app.get('/invites/mine', { preHandler: app.requireUser }, async (req) => {
    const user = await requireActiveUser(app.db, req.user!.id);
    return { items: await invitesForPhone(app.db, user.phone, app.now()) };
  });

  app.post('/invites/accept', { preHandler: app.requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { body } = validate(req, { body: z.object({ token: z.string().min(16).max(200) }) });
    const user = await requireActiveUser(app.db, req.user!.id);
    const r = await acceptInvite(app.db, { token: body.token, userId: user.id, userPhone: user.phone, now: app.now() });
    await writeAudit(app.db, auditFromRequest(req, { action: 'team.invite_accepted', targetType: 'team', targetId: r.team.id, meta: { role: r.role } }));
    return { team: await teamDto(r.team.id, user.id) };
  });

  app.post('/invites/:inviteId/accept', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: inviteIdParams });
    const user = await requireActiveUser(app.db, req.user!.id);
    const r = await acceptInvite(app.db, { inviteId: params.inviteId, userId: user.id, userPhone: user.phone, now: app.now() });
    await writeAudit(app.db, auditFromRequest(req, { action: 'team.invite_accepted', targetType: 'team', targetId: r.team.id, meta: { role: r.role } }));
    return { team: await teamDto(r.team.id, user.id) };
  });

  app.post('/invites/:inviteId/decline', { preHandler: app.requireUser }, async (req): Promise<OkResponse> => {
    const { params } = validate(req, { params: inviteIdParams });
    const user = await requireActiveUser(app.db, req.user!.id);
    const pending = await invitesForPhone(app.db, user.phone, app.now());
    if (!pending.some((i) => i.id === params.inviteId)) throw new AppError('NOT_FOUND', { messageFa: 'دعوت‌نامه پیدا نشد.' });
    await app.db.update(schema.teamInvites).set({ revokedAt: app.now() }).where(eq(schema.teamInvites.id, params.inviteId));
    return { ok: true };
  });

  // --- One team --------------------------------------------------------------------------------

  app.get('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: teamParams });
    const role = await assertTeamRole(app.db, params.id, req.user!.id);
    const team = await getLiveTeam(app.db, params.id);
    const now = app.now();
    const isAdmin = teamRoleAtLeast(role, 'admin');
    return {
      team: await teamDto(team.id, req.user!.id),
      role,
      roleLabelFa: TEAM_ROLE_LABELS_FA[role],
      ownerId: team.ownerId,
      capacity: await teamCapacity(app.db, team, now),
      members: await listMembers(app.db, team.id),
      invites: isAdmin ? (await listPendingInvites(app.db, team.id, now)).map((i) => inviteToDto(i, now)) : [],
    };
  });

  app.patch('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params, body } = validate(req, { params: teamParams, body: z.object({ name: teamName }) });
    await assertTeamRole(app.db, params.id, req.user!.id, { minRole: 'admin' });
    await getLiveTeam(app.db, params.id);
    await app.db.update(schema.teams).set({ name: body.name }).where(eq(schema.teams.id, params.id));
    await writeAudit(app.db, auditFromRequest(req, { action: 'team.renamed', targetType: 'team', targetId: params.id, meta: { name: body.name } }));
    return { team: await teamDto(params.id, req.user!.id) };
  });

  app.delete('/:id', { preHandler: app.requireUser }, async (req): Promise<OkResponse> => {
    const { params } = validate(req, { params: teamParams });
    await assertTeamRole(app.db, params.id, req.user!.id, { permission: 'team.manage' });
    await deleteTeam(app.db, { teamId: params.id, now: app.now() });
    await writeAudit(app.db, auditFromRequest(req, { action: 'team.deleted', targetType: 'team', targetId: params.id }));
    return { ok: true };
  });

  app.get('/:id/members', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: teamParams });
    await assertTeamRole(app.db, params.id, req.user!.id);
    return { items: await listMembers(app.db, params.id) };
  });

  /** Invite by mobile number; returns the single-use invite link (also sent by SMS). */
  app.post('/:id/invites', { preHandler: app.requireUser, config: { rateLimit: { max: 30, timeWindow: '1 hour' } } }, async (req, reply) => {
    const { params, body } = validate(req, { params: teamParams, body: z.object({ phone: iranMobileSchema, role: invitableRole.default('editor') }) });
    const role = await assertTeamRole(app.db, params.id, req.user!.id, { permission: 'members.manage' });
    const team = await getLiveTeam(app.db, params.id);
    const now = app.now();
    const { invite, token } = await createInvite(app.db, { team, inviterId: req.user!.id, inviterRole: role, phone: body.phone, role: body.role, now });
    const inviteUrl = `${app.env.WEB_BASE_URL.replace(/\/+$/, '')}/teams/invite?token=${encodeURIComponent(token)}`;
    const sms = app.sms;
    let smsSent = false;
    if (sms.sendText) {
      try {
        await sms.sendText(invite.phone, `شما به تیم «${team.name}» در تدوین‌گر دعوت شده‌اید. برای پیوستن: ${inviteUrl}`);
        smsSent = true;
      } catch (err) {
        req.log.warn({ err }, 'team invite sms failed');
      }
    }
    await writeAudit(app.db, auditFromRequest(req, { action: 'team.invite_created', targetType: 'team', targetId: team.id, meta: { inviteId: invite.id, role: invite.role } }));
    return reply.status(201).send({ invite: inviteToDto(invite, now), token, inviteUrl, smsSent });
  });

  app.get('/:id/invites', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: teamParams });
    await assertTeamRole(app.db, params.id, req.user!.id, { permission: 'members.manage' });
    const now = app.now();
    return { items: (await listPendingInvites(app.db, params.id, now)).map((i) => inviteToDto(i, now)) };
  });

  app.delete('/:id/invites/:inviteId', { preHandler: app.requireUser }, async (req): Promise<OkResponse> => {
    const { params } = validate(req, { params: inviteParams });
    await assertTeamRole(app.db, params.id, req.user!.id, { permission: 'members.manage' });
    const rows = await app.db
      .update(schema.teamInvites)
      .set({ revokedAt: app.now() })
      .where(and(eq(schema.teamInvites.id, params.inviteId), eq(schema.teamInvites.teamId, params.id), isNull(schema.teamInvites.acceptedAt), isNull(schema.teamInvites.revokedAt)))
      .returning({ id: schema.teamInvites.id });
    if (!rows.length) throw new AppError('NOT_FOUND', { messageFa: 'دعوت‌نامهٔ فعالی پیدا نشد.' });
    await writeAudit(app.db, auditFromRequest(req, { action: 'team.invite_revoked', targetType: 'team', targetId: params.id, meta: { inviteId: params.inviteId } }));
    return { ok: true };
  });

  app.patch('/:id/members/:userId', { preHandler: app.requireUser }, async (req) => {
    const { params, body } = validate(req, { params: memberParams, body: z.object({ role: invitableRole }) });
    const actorRole = await assertTeamRole(app.db, params.id, req.user!.id, { permission: 'members.manage' });
    const previous = await changeMemberRole(app.db, { teamId: params.id, actorRole, targetUserId: params.userId, role: body.role });
    await writeAudit(app.db, auditFromRequest(req, { action: 'team.member_role_changed', targetType: 'team', targetId: params.id, meta: { userId: params.userId, from: previous, to: body.role } }));
    return { items: await listMembers(app.db, params.id) };
  });

  app.delete('/:id/members/:userId', { preHandler: app.requireUser }, async (req): Promise<OkResponse> => {
    const { params } = validate(req, { params: memberParams });
    const self = params.userId === req.user!.id;
    const actorRole = await assertTeamRole(app.db, params.id, req.user!.id, self ? {} : { permission: 'members.manage' });
    const removed = await removeMember(app.db, { teamId: params.id, actorId: req.user!.id, actorRole, targetUserId: params.userId });
    await writeAudit(app.db, auditFromRequest(req, { action: self ? 'team.member_left' : 'team.member_removed', targetType: 'team', targetId: params.id, meta: { userId: params.userId, role: removed } }));
    return { ok: true };
  });

  app.post('/:id/leave', { preHandler: app.requireUser }, async (req): Promise<OkResponse> => {
    const { params } = validate(req, { params: teamParams });
    const actorRole = await assertTeamRole(app.db, params.id, req.user!.id);
    await removeMember(app.db, { teamId: params.id, actorId: req.user!.id, actorRole, targetUserId: req.user!.id });
    await writeAudit(app.db, auditFromRequest(req, { action: 'team.member_left', targetType: 'team', targetId: params.id }));
    return { ok: true };
  });

  app.post('/:id/transfer-ownership', { preHandler: app.requireUser }, async (req) => {
    const { params, body } = validate(req, { params: teamParams, body: z.object({ userId: z.uuid() }) });
    await assertTeamRole(app.db, params.id, req.user!.id, { permission: 'team.manage' });
    await transferOwnership(app.db, { teamId: params.id, ownerId: req.user!.id, newOwnerId: body.userId });
    await writeAudit(app.db, auditFromRequest(req, { action: 'team.ownership_transferred', targetType: 'team', targetId: params.id, meta: { to: body.userId } }));
    return { items: await listMembers(app.db, params.id) };
  });

  /** Shared team wallet (top-ups and spending go through billing/wallet routes with X-Team-Id). */
  app.get('/:id/wallet', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: teamParams });
    const role = await assertTeamRole(app.db, params.id, req.user!.id);
    await getLiveTeam(app.db, params.id);
    const now = app.now();
    const owner = { type: 'team' as const, teamId: params.id };
    await ensureMonthlyGrants(app.db, { owner, now });
    const wallet = await getOrCreateWallet(app.db, owner);
    const b = await getBalance(app.db, wallet.id, { now });
    return {
      teamId: params.id,
      walletId: wallet.id,
      balance: b.balance,
      reserved: b.reserved,
      available: b.available,
      bySource: b.bySource,
      nextExpiry: b.nextExpiry ? { tokens: b.nextExpiry.tokens, expiresAt: b.nextExpiry.expiresAt.toISOString() } : null,
      canSpend: teamRoleAtLeast(role, 'editor'),
      canTopUp: teamRoleAtLeast(role, 'admin'),
    };
  });
};

export default teamsRoutes;
