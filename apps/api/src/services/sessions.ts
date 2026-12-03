import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gt, isNull, schema, type DbOrTx } from '@tadvingari/db';
import { AppError, type AuthTokens, type UserRole } from '@tadvingari/shared';
import { randomToken, sha256 } from '../lib/crypto';
import { signAccessToken } from '../lib/jwt';
import { writeAudit } from './audit';

/*
 * Sessions = refresh-token families. Each login starts a family (`family_id`, also the `sid`
 * claim of access tokens). Refresh tokens are opaque, stored as SHA-256, single-use:
 *   rotate: the presented token is revoked and replaced (`replaced_by_id`) by a new one;
 *   reuse:  presenting an already-rotated token means it leaked → the whole family is revoked;
 *   logout: revokes the family.
 */

export interface SessionMeta {
  userAgent?: string | null;
  ip?: string | null;
}

const REFRESH_PREFIX = 'rt_';

async function accessTokenFor(app: FastifyInstance, user: { id: string; role: UserRole }, familyId: string, now: Date): Promise<string> {
  return signAccessToken(
    { userId: user.id, role: user.role, sessionId: familyId },
    { secret: app.env.JWT_SECRET, issuer: app.env.JWT_ISSUER, ttlSec: app.env.ACCESS_TOKEN_TTL_SEC },
    now,
  );
}

/** Start a new session (login). */
export async function issueSession(app: FastifyInstance, user: { id: string; role: UserRole }, meta: SessionMeta, now: Date): Promise<AuthTokens & { sessionId: string }> {
  const familyId = randomUUID();
  const refreshToken = REFRESH_PREFIX + randomToken(32);
  await app.db.insert(schema.refreshTokens).values({
    userId: user.id,
    tokenHash: sha256(refreshToken),
    familyId,
    expiresAt: new Date(now.getTime() + app.env.REFRESH_TOKEN_TTL_SEC * 1000),
    userAgent: meta.userAgent?.slice(0, 300) ?? null,
    ip: meta.ip ?? null,
    createdAt: now,
  });
  return { accessToken: await accessTokenFor(app, user, familyId, now), refreshToken, expiresIn: app.env.ACCESS_TOKEN_TTL_SEC, sessionId: familyId };
}

async function revokeFamily(app: FastifyInstance, familyId: string, now: Date): Promise<number> {
  const rows = await app.db
    .update(schema.refreshTokens)
    .set({ revokedAt: now })
    .where(and(eq(schema.refreshTokens.familyId, familyId), isNull(schema.refreshTokens.revokedAt)))
    .returning({ id: schema.refreshTokens.id });
  return rows.length;
}

type RotateOutcome = { ok: true; tokens: AuthTokens } | { ok: false; error: AppError; reuse?: { familyId: string; userId: string } };

/** Exchange a refresh token for a new pair (rotation with reuse detection). */
export async function rotateSession(app: FastifyInstance, refreshToken: string, meta: SessionMeta, now: Date): Promise<AuthTokens> {
  const hash = sha256(refreshToken);
  const rt = schema.refreshTokens;
  const outcome = await app.db.transaction(async (tx): Promise<RotateOutcome> => {
    const [row] = await tx.select().from(rt).where(eq(rt.tokenHash, hash)).for('update');
    if (!row) return { ok: false, error: new AppError('TOKEN_INVALID', { messageFa: 'نشست شما معتبر نیست؛ دوباره وارد شوید.' }) };
    if (row.revokedAt) {
      if (row.replacedById) {
        // Reuse of a rotated token: someone else holds this session → kill the whole family.
        await tx.update(rt).set({ revokedAt: now }).where(and(eq(rt.familyId, row.familyId), isNull(rt.revokedAt)));
        return {
          ok: false,
          error: new AppError('TOKEN_INVALID', { messageFa: 'برای امنیت حساب، نشست شما بسته شد؛ دوباره وارد شوید.', details: { reason: 'refresh_token_reuse' } }),
          reuse: { familyId: row.familyId, userId: row.userId },
        };
      }
      return { ok: false, error: new AppError('TOKEN_INVALID', { messageFa: 'نشست شما پایان یافته است؛ دوباره وارد شوید.', details: { reason: 'revoked' } }) };
    }
    if (row.expiresAt.getTime() <= now.getTime()) {
      return { ok: false, error: new AppError('TOKEN_EXPIRED', { messageFa: 'نشست شما منقضی شده است؛ دوباره وارد شوید.', details: { reason: 'refresh_expired' } }) };
    }
    const [user] = await tx.select({ id: schema.users.id, role: schema.users.role, status: schema.users.status }).from(schema.users).where(eq(schema.users.id, row.userId));
    if (!user || user.status !== 'active') {
      await tx.update(rt).set({ revokedAt: now }).where(and(eq(rt.familyId, row.familyId), isNull(rt.revokedAt)));
      return { ok: false, error: new AppError('FORBIDDEN', { messageFa: 'حساب کاربری شما فعال نیست.' }) };
    }
    const next = REFRESH_PREFIX + randomToken(32);
    const [created] = await tx
      .insert(rt)
      .values({
        userId: row.userId,
        tokenHash: sha256(next),
        familyId: row.familyId,
        // Sliding expiry: each rotation extends the session.
        expiresAt: new Date(now.getTime() + app.env.REFRESH_TOKEN_TTL_SEC * 1000),
        userAgent: meta.userAgent?.slice(0, 300) ?? row.userAgent,
        ip: meta.ip ?? row.ip,
        createdAt: now,
      })
      .returning({ id: rt.id });
    await tx.update(rt).set({ revokedAt: now, replacedById: created!.id }).where(eq(rt.id, row.id));
    return {
      ok: true,
      tokens: { accessToken: await accessTokenFor(app, user, row.familyId, now), refreshToken: next, expiresIn: app.env.ACCESS_TOKEN_TTL_SEC },
    };
  });
  if (!outcome.ok) {
    if (outcome.reuse) {
      await writeAudit(app.db, {
        actorType: 'system',
        action: 'auth.refresh_reuse_detected',
        targetType: 'user',
        targetId: outcome.reuse.userId,
        meta: { familyId: outcome.reuse.familyId, userAgent: meta.userAgent ?? null },
        ip: meta.ip ?? null,
      });
    }
    throw outcome.error;
  }
  return outcome.tokens;
}

/** Logout: revoke the session (family) of a refresh token. Unknown tokens are ignored. */
export async function revokeSessionByToken(app: FastifyInstance, refreshToken: string, now: Date): Promise<{ revoked: number; userId: string | null }> {
  const [row] = await app.db
    .select({ familyId: schema.refreshTokens.familyId, userId: schema.refreshTokens.userId })
    .from(schema.refreshTokens)
    .where(eq(schema.refreshTokens.tokenHash, sha256(refreshToken)));
  if (!row) return { revoked: 0, userId: null };
  return { revoked: await revokeFamily(app, row.familyId, now), userId: row.userId };
}

/** Revoke every session of a user (logout everywhere, suspension, account deletion). */
export async function revokeAllSessions(db: DbOrTx, userId: string, now: Date): Promise<number> {
  const rows = await db
    .update(schema.refreshTokens)
    .set({ revokedAt: now })
    .where(and(eq(schema.refreshTokens.userId, userId), isNull(schema.refreshTokens.revokedAt)))
    .returning({ id: schema.refreshTokens.id });
  return rows.length;
}

export async function revokeSessionById(app: FastifyInstance, userId: string, familyId: string, now: Date): Promise<number> {
  const rows = await app.db
    .update(schema.refreshTokens)
    .set({ revokedAt: now })
    .where(and(eq(schema.refreshTokens.userId, userId), eq(schema.refreshTokens.familyId, familyId), isNull(schema.refreshTokens.revokedAt)))
    .returning({ id: schema.refreshTokens.id });
  return rows.length;
}

export interface SessionInfo {
  id: string;
  userAgent: string | null;
  ip: string | null;
  lastUsedAt: string;
  expiresAt: string;
  current: boolean;
}

/** Active sessions (one row per family: its live token). */
export async function listSessions(app: FastifyInstance, userId: string, currentFamilyId: string | undefined, now: Date): Promise<SessionInfo[]> {
  const rows = await app.db
    .select()
    .from(schema.refreshTokens)
    .where(and(eq(schema.refreshTokens.userId, userId), isNull(schema.refreshTokens.revokedAt), gt(schema.refreshTokens.expiresAt, now)))
    .orderBy(desc(schema.refreshTokens.createdAt))
    .limit(50);
  return rows.map((r) => ({
    id: r.familyId,
    userAgent: r.userAgent,
    ip: r.ip,
    lastUsedAt: r.createdAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    current: r.familyId === currentFamilyId,
  }));
}
