import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getEffectivePlan, InsufficientTokensError } from '@tadvingari/billing';
import { and, eq, gt, lt, or, type DbOrTx, type SQL } from '@tadvingari/db';
import type { PgColumn } from 'drizzle-orm/pg-core';
import {
  AppError,
  formatNumber,
  isUuid,
  teamCan,
  type PlanEntitlements,
  type PlanId,
  type TeamPermission,
  type TeamRole,
} from '@tadvingari/shared';
import { getTeamRole, resolveOwnerContext, type OwnerContext } from '../../lib/context';

/*
 * Helpers shared by the editor route areas (assets, projects, templates, jobs, ai, music,
 * brandkits, files): ownership checks for user/team resources, keyset cursors, plan lookups and
 * the Persian "not enough tokens" error.
 */

/** Anything owned by a user personally or by a team (projects, assets, jobs, brand kits). */
export interface OwnedResource {
  ownerType: 'user' | 'team' | 'system';
  userId: string | null;
  teamId: string | null;
}

/**
 * Throws unless `userId` may act on `res` with `permission`. Resources the user cannot see at all
 * answer NOT_FOUND (so ids of other users' resources are not confirmed to exist).
 * System resources (built-in music etc.) are readable by everyone and writable by nobody here.
 * Returns the team role in team context, else null.
 */
export async function assertResourceAccess(
  db: DbOrTx,
  userId: string,
  res: OwnedResource,
  permission: TeamPermission,
  notFoundFa = 'موردی پیدا نشد.',
): Promise<TeamRole | null> {
  if (res.ownerType === 'system') {
    if (permission === 'projects.view') return null;
    throw new AppError('FORBIDDEN');
  }
  if (res.ownerType === 'team' && res.teamId) {
    const role = await getTeamRole(db, res.teamId, userId);
    if (!role) throw new AppError('NOT_FOUND', { messageFa: notFoundFa });
    if (!teamCan(role, permission)) {
      throw new AppError('FORBIDDEN', { messageFa: 'نقش شما در تیم اجازهٔ این کار را نمی‌دهد.', details: { role, permission } });
    }
    return role;
  }
  if (res.userId !== userId) throw new AppError('NOT_FOUND', { messageFa: notFoundFa });
  return null;
}

/** Owner context of the request (personal unless `X-Team-Id`/`teamId` selects a team). */
export function ownerContext(req: FastifyRequest, permission: TeamPermission = 'projects.view'): Promise<OwnerContext> {
  return resolveOwnerContext(req, { permission });
}

/** Columns identifying the owner, for inserts. */
export function ownerColumns(ctx: OwnerContext): { ownerType: 'user' | 'team'; userId: string; teamId: string | null } {
  return { ownerType: ctx.ownerType, userId: ctx.userId, teamId: ctx.teamId };
}

/** WHERE clause selecting rows of the context's owner (personal rows have no team). */
export function ownerWhere(ctx: Pick<OwnerContext, 'userId' | 'teamId'>, cols: { userId: PgColumn; teamId: PgColumn; ownerType?: PgColumn }): SQL {
  if (ctx.teamId) return eq(cols.teamId, ctx.teamId);
  const personal = and(eq(cols.userId, ctx.userId), cols.ownerType ? eq(cols.ownerType, 'user') : undefined);
  return personal!;
}

export interface EffectivePlanInfo {
  plan: PlanId;
  entitlements: PlanEntitlements;
}

/** Effective plan of the context (team plan in team context). */
export async function contextPlan(app: FastifyInstance, ctx: { userId: string; teamId: string | null }): Promise<EffectivePlanInfo> {
  const eff = await getEffectivePlan(app.db, { userId: ctx.userId, teamId: ctx.teamId }, app.now());
  return { plan: eff.plan, entitlements: eff.entitlements };
}

// ---------------------------------------------------------------------------------------------
// Keyset cursors: opaque base64url of `{ t: ISO timestamp, id }`, newest first.
// ---------------------------------------------------------------------------------------------

export interface CursorValue {
  t: Date;
  id: string;
}

export function encodeCursor(row: { createdAt?: Date; updatedAt?: Date; id: string }, field: 'createdAt' | 'updatedAt' = 'createdAt'): string {
  const t = (field === 'createdAt' ? row.createdAt : row.updatedAt) ?? new Date(0);
  return Buffer.from(JSON.stringify({ t: t.toISOString(), id: row.id })).toString('base64url');
}

export function decodeCursor(cursor: string | undefined | null): CursorValue | null {
  if (!cursor) return null;
  try {
    const raw = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { t?: unknown; id?: unknown };
    const t = typeof raw.t === 'string' ? new Date(raw.t) : null;
    if (!t || Number.isNaN(t.getTime()) || typeof raw.id !== 'string' || !isUuid(raw.id)) throw new Error('bad cursor');
    return { t, id: raw.id };
  } catch {
    throw new AppError('VALIDATION_ERROR', { messageFa: 'نشانگر صفحه‌بندی نامعتبر است.', details: { issues: [{ path: 'cursor', message: 'invalid cursor', code: 'invalid_cursor' }] } });
  }
}

/** `(col, id) < (cursor.t, cursor.id)` for newest-first keyset pagination. */
export function beforeCursor(cursor: CursorValue | null, col: PgColumn, idCol: PgColumn): SQL | undefined {
  if (!cursor) return undefined;
  return or(lt(col, cursor.t), and(eq(col, cursor.t), lt(idCol, cursor.id)));
}

/** `(col, id) > (cursor.t, cursor.id)` for oldest-first keyset pagination. */
export function afterCursor(cursor: CursorValue | null, col: PgColumn, idCol: PgColumn): SQL | undefined {
  if (!cursor) return undefined;
  return or(gt(col, cursor.t), and(eq(col, cursor.t), gt(idCol, cursor.id)));
}

/** Split a `limit + 1` result into a page. */
export function page<T>(rows: T[], limit: number, cursorOf: (row: T) => string): { items: T[]; nextCursor: string | null } {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit && items.length ? cursorOf(items[items.length - 1]!) : null };
}

/** NOT_FOUND unless `id` is a UUID (avoids Postgres cast errors on malformed ids). */
export function assertUuid(id: string, messageFa = 'موردی پیدا نشد.'): string {
  if (!isUuid(id)) throw new AppError('NOT_FOUND', { messageFa });
  return id;
}

/** Persian-digit integer. */
export function fa(n: number): string {
  return formatNumber(n, { persian: true });
}

/** 402 with a Persian explanation and a top-up hint (wallet page + package list endpoint). */
export function insufficientTokens(required: number, available: number, extra: Record<string, unknown> = {}): AppError {
  const short = Math.max(0, required - available);
  return new AppError('INSUFFICIENT_TOKENS', {
    messageFa: `برای این عملیات ${fa(required)} توکن لازم است ولی موجودی قابل‌استفادهٔ شما ${fa(Math.max(0, available))} توکن است. برای ادامه حداقل ${fa(short)} توکن از بخش «کیف پول» بخرید.`,
    details: { required, available: Math.max(0, available), shortfall: short, topUp: { webPath: '/wallet', packagesEndpoint: '/v1/wallet/packages' }, ...extra },
  });
}

/** Convert billing's InsufficientTokensError into our Persian 402; rethrow anything else. */
export function rethrowInsufficient(err: unknown, extra: Record<string, unknown> = {}): never {
  if (err instanceof InsufficientTokensError) {
    throw insufficientTokens(err.required, err.available, extra);
  }
  throw err;
}
