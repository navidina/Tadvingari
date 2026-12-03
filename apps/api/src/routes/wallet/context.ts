import { createHmac } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull, schema } from '@tadvingari/db';
import {
  ensureMonthlyGrants,
  getConfigNumber,
  getOrCreateWallet,
  PRICING_KEYS,
  type PaymentRow,
  type SellerInfo,
  type WalletOwner,
  type WalletRow,
} from '@tadvingari/billing';
import { AppError, isUuid, teamCan, type PaymentDto, type TeamPermission, type TeamRole } from '@tadvingari/shared';
import { safeEqual } from '../../lib/crypto';

/*
 * Billing request context shared by the wallet, billing, plans, payments, invoices and marketplace
 * route areas (and usable by any area that spends tokens, e.g. `ai`):
 *   - personal context by default;
 *   - team context when the request carries `X-Team-Id` (or `teamId` in query/body), after a
 *     membership + permission check → the team's shared wallet.
 */

export const TEAM_HEADER = 'x-team-id';

export interface BillingContext {
  userId: string;
  teamId: string | null;
  teamRole: TeamRole | null;
  owner: WalletOwner;
}

function pickTeamId(req: FastifyRequest): string | undefined {
  const header = req.headers[TEAM_HEADER];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  if (fromHeader) return fromHeader.trim();
  const q = req.query as Record<string, unknown> | undefined;
  if (q && typeof q.teamId === 'string' && q.teamId) return q.teamId;
  const b = req.body as Record<string, unknown> | undefined;
  if (b && typeof b === 'object' && typeof b.teamId === 'string' && b.teamId) return b.teamId;
  return undefined;
}

/** Team membership of a user (null if not a member or the team was deleted). */
export async function teamMembership(app: FastifyInstance, teamId: string, userId: string): Promise<TeamRole | null> {
  if (!isUuid(teamId)) return null;
  const [row] = await app.db
    .select({ role: schema.teamMembers.role })
    .from(schema.teamMembers)
    .innerJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
    .where(and(eq(schema.teamMembers.teamId, teamId), eq(schema.teamMembers.userId, userId), isNull(schema.teams.deletedAt)));
  return row?.role ?? null;
}

/**
 * Resolve the billing context of an authenticated request. In team context the member must have
 * `permission` (default: `projects.view`, i.e. any member).
 */
export async function resolveBillingContext(app: FastifyInstance, req: FastifyRequest, permission: TeamPermission = 'projects.view'): Promise<BillingContext> {
  const user = req.user;
  if (!user) throw new AppError('UNAUTHORIZED');
  const teamId = pickTeamId(req);
  if (!teamId) return { userId: user.id, teamId: null, teamRole: null, owner: { type: 'user', userId: user.id } };
  const role = await teamMembership(app, teamId, user.id);
  if (!role) throw new AppError('FORBIDDEN', { messageFa: 'شما عضو این تیم نیستید.' });
  if (!teamCan(role, permission)) throw new AppError('FORBIDDEN', { messageFa: 'نقش شما در تیم اجازهٔ این کار را نمی‌دهد.', details: { permission, role } });
  return { userId: user.id, teamId, teamRole: role, owner: { type: 'team', teamId } };
}

/** Wallet of the context (created on first use) after issuing any due monthly grants. */
export async function contextWallet(app: FastifyInstance, ctx: BillingContext): Promise<WalletRow> {
  await ensureMonthlyGrants(app.db, { owner: ctx.owner, now: app.now() });
  return getOrCreateWallet(app.db, ctx.owner);
}

export function sellerFromEnv(app: FastifyInstance): SellerInfo {
  const e = app.env;
  return {
    legalName: e.SELLER_LEGAL_NAME,
    nationalId: e.SELLER_NATIONAL_ID ?? null,
    economicCode: e.SELLER_ECONOMIC_CODE ?? null,
    address: e.SELLER_ADDRESS ?? null,
    postalCode: e.SELLER_POSTAL_CODE ?? null,
    phone: e.SELLER_PHONE ?? null,
  };
}

/** VAT rate: `pricing_config.vat_percent` (admin-editable) falling back to env VAT_PERCENT. */
export async function vatPercent(app: FastifyInstance): Promise<number> {
  return getConfigNumber(app.db, PRICING_KEYS.vatPercent, app.env.VAT_PERCENT);
}

export async function userPhone(app: FastifyInstance, userId: string): Promise<string | undefined> {
  const [u] = await app.db.select({ phone: schema.users.phone }).from(schema.users).where(eq(schema.users.id, userId));
  return u?.phone ?? undefined;
}

/** True if the user may see a payment/invoice owned by `userId`/`teamId`. */
export async function canAccessOwned(app: FastifyInstance, userId: string, owned: { userId: string | null; teamId: string | null }): Promise<boolean> {
  if (owned.teamId) {
    const role = await teamMembership(app, owned.teamId, userId);
    return role !== null && teamCan(role, 'team.billing');
  }
  return owned.userId === userId;
}

export function paymentToDto(p: PaymentRow): PaymentDto {
  return {
    id: p.id,
    status: p.status,
    amountRial: p.amountRial,
    gateway: p.gateway,
    refId: p.refId,
    purpose: p.purpose,
    invoiceId: p.invoiceId,
    createdAt: p.createdAt.toISOString(),
    paidAt: p.paidAt?.toISOString() ?? null,
  };
}

// --- Signed links (open an invoice in a new tab without a Bearer header) ---------------------

export function signResource(secret: string, resource: string, expiresAtSec: number): string {
  return createHmac('sha256', secret).update(`${resource}:${expiresAtSec}`).digest('base64url');
}

export function verifyResourceSignature(secret: string, resource: string, expiresAtSec: number, sig: string, nowMs: number): boolean {
  if (!Number.isFinite(expiresAtSec) || expiresAtSec * 1000 < nowMs) return false;
  return safeEqual(signResource(secret, resource, expiresAtSec), sig);
}
