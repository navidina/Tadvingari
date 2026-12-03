import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@tadvingari/db';
import { processAccountDeletions } from '../src/services/account-deletion';
import { createTestApp, type TestApp, type TestUser } from './helpers';

let t: TestApp;
let clock = new Date('2026-06-01T08:00:00Z');

beforeAll(async () => {
  t = await createTestApp('users_teams', { env: { WEB_BASE_URL: 'http://web.test' }, overrides: { now: () => clock } });
});
afterAll(async () => {
  await t?.close();
});

const company = { buyerType: 'company', name: 'شرکت نمونه', nationalId: '10101234567', economicCode: '411111111111', postalCode: '1234567890', address: 'تهران، خیابان آزادی' };

async function createTeam(owner: TestUser, name = 'تیم محتوا', plan: 'free' | 'business' = 'business'): Promise<string> {
  const res = await t.app.inject({ method: 'POST', url: '/v1/teams', headers: t.auth(owner), payload: { name } });
  expect(res.statusCode, res.body).toBe(201);
  const id = res.json().team.id as string;
  if (plan !== 'free') await t.db.update(schema.teams).set({ plan }).where(eq(schema.teams.id, id));
  return id;
}

async function inviteAndJoin(teamId: string, inviter: TestUser, invitee: TestUser, role: 'admin' | 'editor' | 'viewer') {
  const inv = await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/invites`, headers: t.auth(inviter), payload: { phone: invitee.phone, role } });
  expect(inv.statusCode, inv.body).toBe(201);
  const acc = await t.app.inject({ method: 'POST', url: '/v1/teams/invites/accept', headers: t.auth(invitee), payload: { token: inv.json().token } });
  expect(acc.statusCode, acc.body).toBe(200);
  return inv.json();
}

describe('users/me', () => {
  it('requires auth', async () => {
    const res = await t.app.inject({ url: '/v1/users/me' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.messageFa).toBeTruthy();
  });

  it('reads and updates the profile', async () => {
    const u = await t.createUser({ name: 'سارا' });
    const me = await t.app.inject({ url: '/v1/users/me', headers: t.auth(u) });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ user: { id: u.id, name: 'سارا', phone: u.phone }, teams: [], legalInfo: null, deletionRequestedAt: null });

    const patch = await t.app.inject({ method: 'PATCH', url: '/v1/users/me', headers: t.auth(u), payload: { name: 'سارا احمدی', email: 'Sara@Example.com' } });
    expect(patch.statusCode, patch.body).toBe(200);
    expect(patch.json().user).toMatchObject({ name: 'سارا احمدی', email: 'sara@example.com' });
  });

  it("refuses someone else's asset as avatar", async () => {
    const a = await t.createUser();
    const b = await t.createUser();
    const [asset] = await t.db
      .insert(schema.assets)
      .values({ ownerType: 'user', userId: b.id, kind: 'image', status: 'ready', storageKey: `u/${b.id}/a.png`, filename: 'a.png', mime: 'image/png', sizeBytes: 10 })
      .returning();
    const res = await t.app.inject({ method: 'PATCH', url: '/v1/users/me', headers: t.auth(a), payload: { avatarAssetId: asset!.id } });
    expect(res.statusCode).toBe(400);
    const ok = await t.app.inject({ method: 'PATCH', url: '/v1/users/me', headers: t.auth(b), payload: { avatarAssetId: asset!.id } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().user.avatarUrl).toBeTruthy();
  });

  it('stores legal info for invoices (company needs a national id)', async () => {
    const u = await t.createUser();
    const bad = await t.app.inject({ method: 'PUT', url: '/v1/users/me/legal', headers: t.auth(u), payload: { ...company, nationalId: undefined } });
    expect(bad.statusCode).toBe(400);
    const ok = await t.app.inject({ method: 'PUT', url: '/v1/users/me/legal', headers: t.auth(u), payload: company });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await t.app.inject({ url: '/v1/users/me/legal', headers: t.auth(u) })).json().legalInfo).toMatchObject({ nationalId: '10101234567' });
    expect((await t.app.inject({ method: 'DELETE', url: '/v1/users/me/legal', headers: t.auth(u) })).statusCode).toBe(200);
    expect((await t.app.inject({ url: '/v1/users/me/legal', headers: t.auth(u) })).json().legalInfo).toBeNull();
  });

  it('returns the usage summary (personal and team context)', async () => {
    const u = await t.createUser();
    const res = await t.app.inject({ url: '/v1/users/me/usage', headers: t.auth(u) });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.plan).toBe('free');
    expect(body.renderMinutes).toMatchObject({ used: 0 });
    expect(body.renderMinutes.limit).toBeGreaterThan(0);
    expect(body.tokens).toMatchObject({ balance: 10, available: 10, grantedThisPeriod: 10, spentThisPeriod: 0 });

    const other = await t.createUser();
    const teamId = await createTeam(other);
    const denied = await t.app.inject({ url: '/v1/users/me/usage', headers: { ...t.auth(u), 'x-team-id': teamId } });
    expect(denied.statusCode).toBe(403);
    const mine = await t.app.inject({ url: '/v1/users/me/usage', headers: { ...t.auth(other), 'x-team-id': teamId } });
    expect(mine.statusCode).toBe(200);
    expect(mine.json().plan).toBe('business');
  });

  it('handles account deletion requests (grace period, cancel, anonymize)', async () => {
    const u = await t.createUser();
    const req1 = await t.app.inject({ method: 'POST', url: '/v1/users/me/deletion-request', headers: t.auth(u), payload: { reason: 'دیگر لازم ندارم' } });
    expect(req1.statusCode, req1.body).toBe(200);
    expect(new Date(req1.json().deletionScheduledFor).getTime() - clock.getTime()).toBe(14 * 86_400_000);
    expect((await t.app.inject({ url: '/v1/users/me', headers: t.auth(u) })).json().deletionRequestedAt).toBeTruthy();
    expect((await t.app.inject({ method: 'DELETE', url: '/v1/users/me/deletion-request', headers: t.auth(u) })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'DELETE', url: '/v1/users/me/deletion-request', headers: t.auth(u) })).statusCode).toBe(404);

    // Owner of a team with other members must transfer it first.
    const owner = await t.createUser();
    const member = await t.createUser();
    const teamId = await createTeam(owner);
    await inviteAndJoin(teamId, owner, member, 'editor');
    const blocked = await t.app.inject({ method: 'POST', url: '/v1/users/me/deletion-request', headers: t.auth(owner), payload: {} });
    expect(blocked.statusCode).toBe(409);

    // Processed only after the grace period.
    await t.app.inject({ method: 'POST', url: '/v1/users/me/deletion-request', headers: t.auth(u), payload: {} });
    expect(await processAccountDeletions(t.db, new Date(clock.getTime() + 13 * 86_400_000))).not.toContain(u.id);
    expect(await processAccountDeletions(t.db, new Date(clock.getTime() + 15 * 86_400_000))).toContain(u.id);
    const [row] = await t.db.select().from(schema.users).where(eq(schema.users.id, u.id));
    expect(row).toMatchObject({ status: 'deleted', phone: `deleted:${u.id}`, name: null });
    expect((await t.app.inject({ url: '/v1/users/me', headers: t.auth(u) })).statusCode).toBe(404);
  });
});

describe('teams', () => {
  it('creates a team with the creator as owner and a team wallet', async () => {
    const owner = await t.createUser();
    const teamId = await createTeam(owner, 'استودیو آبی', 'free');
    const list = await t.app.inject({ url: '/v1/teams', headers: t.auth(owner) });
    expect(list.json().items).toEqual([expect.objectContaining({ id: teamId, role: 'owner' })]);
    const detail = await t.app.inject({ url: `/v1/teams/${teamId}`, headers: t.auth(owner) });
    expect(detail.json()).toMatchObject({ role: 'owner', roleLabelFa: 'مالک', capacity: { plan: 'free', teamsEnabled: false } });
    const wallet = await t.app.inject({ url: `/v1/teams/${teamId}/wallet`, headers: t.auth(owner) });
    expect(wallet.statusCode, wallet.body).toBe(200);
    expect(wallet.json()).toMatchObject({ teamId, canSpend: true, canTopUp: true });
  });

  it('requires the business plan to invite', async () => {
    const owner = await t.createUser();
    const teamId = await createTeam(owner, 'تیم رایگان', 'free');
    const res = await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/invites`, headers: t.auth(owner), payload: { phone: '09351112233', role: 'editor' } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('PLAN_REQUIRED');
  });

  it('invites by phone; only the invited phone can accept; tokens are single-use', async () => {
    const owner = await t.createUser();
    const invitee = await t.createUser();
    const stranger = await t.createUser();
    const teamId = await createTeam(owner);
    const inv = await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/invites`, headers: t.auth(owner), payload: { phone: invitee.phone, role: 'editor' } });
    expect(inv.statusCode, inv.body).toBe(201);
    const body = inv.json();
    expect(body.inviteUrl).toBe(`http://web.test/teams/invite?token=${encodeURIComponent(body.token)}`);
    expect(body.invite).toMatchObject({ role: 'editor', status: 'pending' });
    expect(body.smsSent).toBe(true);
    expect(t.sms.lastMessageFor(invitee.phone)).toContain(body.token);
    // Only the hash is stored.
    const [row] = await t.db.select().from(schema.teamInvites).where(eq(schema.teamInvites.id, body.invite.id));
    expect(row!.tokenHash).not.toBe(body.token);

    expect((await t.app.inject({ url: '/v1/teams/invites/mine', headers: t.auth(invitee) })).json().items).toHaveLength(1);
    const wrong = await t.app.inject({ method: 'POST', url: '/v1/teams/invites/accept', headers: t.auth(stranger), payload: { token: body.token } });
    expect(wrong.statusCode).toBe(404);
    const ok = await t.app.inject({ method: 'POST', url: '/v1/teams/invites/accept', headers: t.auth(invitee), payload: { token: body.token } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().team).toMatchObject({ id: teamId, role: 'editor' });
    const again = await t.app.inject({ method: 'POST', url: '/v1/teams/invites/accept', headers: t.auth(invitee), payload: { token: body.token } });
    expect(again.statusCode).toBe(409);
    // Already a member → cannot be invited again.
    const dup = await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/invites`, headers: t.auth(owner), payload: { phone: invitee.phone } });
    expect(dup.statusCode).toBe(409);
  });

  it('expires invites after 7 days and supports decline / revoke', async () => {
    const owner = await t.createUser();
    const a = await t.createUser();
    const b = await t.createUser();
    const teamId = await createTeam(owner);
    const invA = (await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/invites`, headers: t.auth(owner), payload: { phone: a.phone } })).json();
    const invB = (await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/invites`, headers: t.auth(owner), payload: { phone: b.phone } })).json();
    expect((await t.app.inject({ method: 'POST', url: `/v1/teams/invites/${invB.invite.id}/decline`, headers: t.auth(b) })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/teams/${teamId}/invites/${invB.invite.id}`, headers: t.auth(owner) })).statusCode).toBe(404);

    const saved = clock;
    clock = new Date(clock.getTime() + 8 * 86_400_000);
    try {
      const late = await t.app.inject({ method: 'POST', url: '/v1/teams/invites/accept', headers: t.auth(a), payload: { token: invA.token } });
      expect(late.statusCode).toBe(409);
    } finally {
      clock = saved;
    }
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/teams/${teamId}/invites/${invA.invite.id}`, headers: t.auth(owner) })).statusCode).toBe(200);
    const accept = await t.app.inject({ method: 'POST', url: `/v1/teams/invites/${invA.invite.id}/accept`, headers: t.auth(a) });
    expect(accept.statusCode).toBe(409);
  });

  it('enforces role permissions (owner > admin > editor > viewer)', async () => {
    const owner = await t.createUser();
    const admin = await t.createUser();
    const editor = await t.createUser();
    const viewer = await t.createUser();
    const outsider = await t.createUser();
    const teamId = await createTeam(owner);
    await inviteAndJoin(teamId, owner, admin, 'admin');
    await inviteAndJoin(teamId, admin, editor, 'editor');
    await inviteAndJoin(teamId, owner, viewer, 'viewer');

    // Outsiders see nothing.
    expect((await t.app.inject({ url: `/v1/teams/${teamId}`, headers: t.auth(outsider) })).statusCode).toBe(403);
    expect((await t.app.inject({ url: `/v1/teams/${teamId}/members`, headers: t.auth(outsider) })).statusCode).toBe(403);
    // Members can read.
    const members = (await t.app.inject({ url: `/v1/teams/${teamId}/members`, headers: t.auth(viewer) })).json().items as { userId: string; role: string; phoneMasked: string }[];
    expect(members.map((m) => m.role)).toEqual(['owner', 'admin', 'editor', 'viewer']);
    expect(members[0]!.phoneMasked).not.toBe(owner.phone);
    // Viewer detail hides invites; viewer cannot spend from the wallet.
    expect((await t.app.inject({ url: `/v1/teams/${teamId}`, headers: t.auth(viewer) })).json().invites).toEqual([]);
    expect((await t.app.inject({ url: `/v1/teams/${teamId}/wallet`, headers: t.auth(viewer) })).json()).toMatchObject({ canSpend: false, canTopUp: false });

    // Editors cannot invite or rename.
    const edInv = await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/invites`, headers: t.auth(editor), payload: { phone: outsider.phone } });
    expect(edInv.statusCode).toBe(403);
    expect((await t.app.inject({ method: 'PATCH', url: `/v1/teams/${teamId}`, headers: t.auth(editor), payload: { name: 'نام جدید' } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'PATCH', url: `/v1/teams/${teamId}`, headers: t.auth(admin), payload: { name: 'نام جدید' } })).statusCode).toBe(200);

    // Admins manage editors/viewers but not other admins or the owner, and cannot grant admin.
    expect((await t.app.inject({ method: 'PATCH', url: `/v1/teams/${teamId}/members/${viewer.id}`, headers: t.auth(admin), payload: { role: 'editor' } })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'PATCH', url: `/v1/teams/${teamId}/members/${viewer.id}`, headers: t.auth(admin), payload: { role: 'admin' } })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/teams/${teamId}/members/${owner.id}`, headers: t.auth(admin) })).statusCode).toBe(409);
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/teams/${teamId}/members/${admin.id}`, headers: t.auth(editor) })).statusCode).toBe(403);
    const inviteAdmin = await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/invites`, headers: t.auth(admin), payload: { phone: outsider.phone, role: 'admin' } });
    expect(inviteAdmin.statusCode).toBe(403);

    // Only the owner deletes the team.
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/teams/${teamId}`, headers: t.auth(admin) })).statusCode).toBe(403);

    // Remove / leave.
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/teams/${teamId}/members/${editor.id}`, headers: t.auth(admin) })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/leave`, headers: t.auth(viewer) })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/leave`, headers: t.auth(owner) })).statusCode).toBe(409);
    expect((await t.app.inject({ url: `/v1/teams/${teamId}`, headers: t.auth(editor) })).statusCode).toBe(403);

    // Transfer ownership → previous owner becomes admin.
    const tr = await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/transfer-ownership`, headers: t.auth(owner), payload: { userId: admin.id } });
    expect(tr.statusCode, tr.body).toBe(200);
    expect(tr.json().items.find((m: { userId: string }) => m.userId === owner.id).role).toBe('admin');
    const [team] = await t.db.select().from(schema.teams).where(eq(schema.teams.id, teamId));
    expect(team!.ownerId).toBe(admin.id);

    // New owner deletes the team; it disappears for everyone.
    expect((await t.app.inject({ method: 'DELETE', url: `/v1/teams/${teamId}`, headers: t.auth(admin) })).statusCode).toBe(200);
    expect((await t.app.inject({ url: `/v1/teams/${teamId}`, headers: t.auth(admin) })).statusCode).toBe(403);
    expect((await t.app.inject({ url: '/v1/teams', headers: t.auth(owner) })).json().items).toEqual([]);
  });

  it('enforces the plan member limit', async () => {
    const owner = await t.createUser();
    const teamId = await createTeam(owner);
    const [biz] = await t.db.select().from(schema.plans).where(eq(schema.plans.id, 'business'));
    const original = biz!.entitlements;
    await t.db.update(schema.plans).set({ entitlements: { ...original, maxTeamMembers: 2 } }).where(eq(schema.plans.id, 'business'));
    try {
      const a = await t.createUser();
      const b = await t.createUser();
      const okInv = await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/invites`, headers: t.auth(owner), payload: { phone: a.phone } });
      expect(okInv.statusCode).toBe(201);
      const full = await t.app.inject({ method: 'POST', url: `/v1/teams/${teamId}/invites`, headers: t.auth(owner), payload: { phone: b.phone } });
      expect(full.statusCode).toBe(403);
      expect(full.json().error.code).toBe('TEAM_MEMBER_LIMIT');
    } finally {
      await t.db.update(schema.plans).set({ entitlements: original }).where(eq(schema.plans.id, 'business'));
    }
  });
});
