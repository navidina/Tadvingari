import type { FastifyInstance } from 'fastify';
import { ensureMonthlyGrants, getOrCreateWallet } from '@tadvingari/billing';
import { and, asc, eq, inArray, isNull, schema, sql, type DbOrTx } from '@tadvingari/db';
import { AppError, envList, normalizeIranMobile, type TeamDto, type UserDto } from '@tadvingari/shared';
import type { ObjectStorage } from '@tadvingari/storage';
import { track } from '../lib/analytics';
import { attributeSignup, ensureReferralCode, type AttributionResult } from './referrals';

export type UserRow = typeof schema.users.$inferSelect;

const AVATAR_URL_TTL_SEC = 24 * 3600;

/** Signed URL of a user's avatar image asset (null when unset or missing). */
export async function avatarUrlFor(db: DbOrTx, storage: ObjectStorage, assetId: string | null): Promise<string | null> {
  if (!assetId) return null;
  const [asset] = await db
    .select({ key: schema.assets.storageKey, deletedAt: schema.assets.deletedAt, status: schema.assets.status })
    .from(schema.assets)
    .where(eq(schema.assets.id, assetId));
  if (!asset || asset.deletedAt) return null;
  try {
    return await storage.getSignedDownloadUrl(asset.key, { expiresInSec: AVATAR_URL_TTL_SEC });
  } catch {
    return null;
  }
}

export async function userToDto(db: DbOrTx, storage: ObjectStorage, u: UserRow): Promise<UserDto> {
  return {
    id: u.id,
    phone: u.phone,
    name: u.name,
    email: u.email,
    role: u.role,
    plan: u.plan,
    avatarUrl: await avatarUrlFor(db, storage, u.avatarAssetId),
    referralCode: u.referralCode,
    createdAt: u.createdAt.toISOString(),
  };
}

export async function getUser(db: DbOrTx, userId: string): Promise<UserRow | null> {
  const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId));
  return u ?? null;
}

/** Live user or 404/403 (suspended / deleted accounts cannot act). */
export async function requireActiveUser(db: DbOrTx, userId: string): Promise<UserRow> {
  const u = await getUser(db, userId);
  if (!u || u.status === 'deleted') throw new AppError('NOT_FOUND', { messageFa: 'حساب کاربری پیدا نشد.' });
  if (u.status === 'suspended') throw new AppError('FORBIDDEN', { messageFa: 'حساب کاربری شما مسدود شده است؛ با پشتیبانی تماس بگیرید.' });
  return u;
}

/** Teams the user belongs to (live teams only), oldest membership first. */
export async function listUserTeams(db: DbOrTx, userId: string): Promise<TeamDto[]> {
  const rows = await db
    .select({ team: schema.teams, role: schema.teamMembers.role })
    .from(schema.teamMembers)
    .innerJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
    .where(and(eq(schema.teamMembers.userId, userId), isNull(schema.teams.deletedAt)))
    .orderBy(asc(schema.teamMembers.createdAt));
  if (rows.length === 0) return [];
  const counts = await db
    .select({ teamId: schema.teamMembers.teamId, n: sql<number>`count(*)::int` })
    .from(schema.teamMembers)
    .where(inArray(schema.teamMembers.teamId, rows.map((r) => r.team.id)))
    .groupBy(schema.teamMembers.teamId);
  const byTeam = new Map(counts.map((c) => [c.teamId, c.n]));
  return rows.map(({ team, role }) => ({
    id: team.id,
    name: team.name,
    role,
    plan: team.plan,
    memberCount: byTeam.get(team.id) ?? 1,
    createdAt: team.createdAt.toISOString(),
  }));
}

export interface LoginUserResult {
  user: UserRow;
  isNew: boolean;
  referral: AttributionResult | null;
}

/**
 * Find the account for a verified phone, or create it with its onboarding: personal wallet +
 * free monthly gift, own referral code, admin role for ADMIN_PHONES, referral attribution.
 * Suspended accounts are refused.
 */
export async function loginOrCreateUser(
  app: FastifyInstance,
  input: { phone: string; referralCode?: string; now: Date; log?: (err: unknown, msg: string) => void },
): Promise<LoginUserResult> {
  const db = app.db;
  const phone = normalizeIranMobile(input.phone);
  if (!phone) throw new AppError('INVALID_PHONE');
  const adminPhones = new Set(envList(app.env.ADMIN_PHONES).map((p) => normalizeIranMobile(p)).filter((p): p is string => Boolean(p)));

  let [user] = await db.select().from(schema.users).where(eq(schema.users.phone, phone));
  let isNew = false;
  if (!user) {
    const [created] = await db
      .insert(schema.users)
      .values({ phone, role: adminPhones.has(phone) ? 'admin' : 'user', createdAt: input.now, lastLoginAt: input.now })
      .onConflictDoNothing({ target: schema.users.phone })
      .returning();
    if (created) {
      user = created;
      isNew = true;
    } else {
      [user] = await db.select().from(schema.users).where(eq(schema.users.phone, phone));
    }
  }
  if (!user) throw new AppError('INTERNAL', { message: 'user creation failed' });
  if (user.status === 'suspended') throw new AppError('FORBIDDEN', { messageFa: 'حساب کاربری شما مسدود شده است؛ با پشتیبانی تماس بگیرید.' });
  if (user.status === 'deleted') throw new AppError('FORBIDDEN', { messageFa: 'این حساب کاربری حذف شده است.' });

  let referral: AttributionResult | null = null;
  if (isNew) {
    await ensureReferralCode(db, user.id);
    const wallet = await getOrCreateWallet(db, { type: 'user', userId: user.id });
    await ensureMonthlyGrants(db, { owner: { type: 'user', userId: user.id }, now: input.now });
    if (input.referralCode) {
      try {
        referral = await attributeSignup(db, { refereeId: user.id, code: input.referralCode, now: input.now });
      } catch (err) {
        // A bad referral must never block a signup.
        input.log?.(err, 'referral attribution failed');
      }
    }
    await track(db, user.id, 'signup', { referred: Boolean(referral), affiliate: Boolean(referral?.affiliateId), walletId: wallet.id }, { ts: input.now });
    if (referral) await track(db, user.id, 'referral_signup', { referrerId: referral.referrerId, affiliateId: referral.affiliateId }, { ts: input.now });
  } else {
    if (adminPhones.has(phone) && user.role !== 'admin') {
      // Bootstrap: configured admin phones are promoted on login.
      await db.update(schema.users).set({ role: 'admin' }).where(eq(schema.users.id, user.id));
    }
    await db.update(schema.users).set({ lastLoginAt: input.now }).where(eq(schema.users.id, user.id));
    await track(db, user.id, 'login', null, { ts: input.now });
  }
  const fresh = await getUser(db, user.id);
  return { user: fresh!, isNew, referral };
}
