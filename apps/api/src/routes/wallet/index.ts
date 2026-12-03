import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  estimateOp,
  getBalance,
  getEffectivePlan,
  listTokenPackages,
  listTransactions,
  startPackageCheckout,
  type WalletBalance,
} from '@tadvingari/billing';
import type { walletTransactions } from '@tadvingari/db';
import {
  invoiceBuyerSchema,
  purchaseTokensBodySchema,
  tokenOpSchema,
  WALLET_TX_LABELS_FA,
  WALLET_TX_TYPES,
  type PaymentStartResponse,
  type WalletDto,
  type WalletTransactionDto,
} from '@tadvingari/shared';
import { validate } from '../../lib/validate';
import { contextWallet, resolveBillingContext, userPhone, vatPercent } from './context';

export interface WalletResponse extends WalletDto {
  bySource: WalletBalance['bySource'];
  teamId: string | null;
}

export function walletToDto(b: WalletBalance): WalletDto & { bySource: WalletBalance['bySource'] } {
  return {
    id: b.walletId,
    ownerType: b.ownerType,
    balance: b.balance,
    reserved: b.reserved,
    available: b.available,
    nextExpiry: b.nextExpiry ? { tokens: b.nextExpiry.tokens, expiresAt: b.nextExpiry.expiresAt.toISOString() } : null,
    bySource: b.bySource,
  };
}

export function transactionToDto(t: typeof walletTransactions.$inferSelect): WalletTransactionDto & { reservedDelta: number; typeLabelFa: string } {
  return {
    id: t.id,
    type: t.type,
    typeLabelFa: WALLET_TX_LABELS_FA[t.type],
    amount: t.amount,
    reservedDelta: t.reservedDelta,
    balanceAfter: t.balanceAfter,
    refType: t.refType,
    refId: t.refId,
    descriptionFa: t.descriptionFa,
    expiresAt: t.expiresAt?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
  };
}

const transactionsQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  type: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim()) : undefined))
    .pipe(z.array(z.enum(WALLET_TX_TYPES)).optional()),
  teamId: z.string().optional(),
});

const estimateQuerySchema = z.object({
  op: tokenOpSchema,
  seconds: z.coerce.number().min(0).max(24 * 3600).optional(),
  count: z.coerce.number().int().min(1).max(100).optional(),
  teamId: z.string().optional(),
});

const purchaseBodySchema = purchaseTokensBodySchema.extend({ buyer: invoiceBuyerSchema.optional() });

/**
 * Route area `wallet` — wallet balance, ledger, cost estimates, token packages and package purchase.
 * Mounted at `/v1/wallet`. Team wallet when `X-Team-Id` is sent (membership checked).
 */
const walletRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'wallet' }));

  /** Balance (available = balance − reserved), breakdown by source and the soonest expiry. */
  app.get('/', { preHandler: app.requireUser }, async (req): Promise<WalletResponse> => {
    const ctx = await resolveBillingContext(app, req);
    const wallet = await contextWallet(app, ctx);
    const balance = await getBalance(app.db, wallet.id, { now: app.now() });
    return { ...walletToDto(balance), teamId: ctx.teamId };
  });

  /** Ledger, newest first: `?cursor&limit&type=settle,purchase`. */
  app.get('/transactions', { preHandler: app.requireUser }, async (req) => {
    const { query } = validate(req, { query: transactionsQuerySchema });
    const ctx = await resolveBillingContext(app, req);
    const wallet = await contextWallet(app, ctx);
    const page = await listTransactions(app.db, wallet.id, { cursor: query.cursor, limit: query.limit, types: query.type });
    return { items: page.items.map(transactionToDto), nextCursor: page.nextCursor };
  });

  /** Token cost of an operation before running it, and whether the wallet can afford it. */
  app.get('/estimate', { preHandler: app.requireUser }, async (req) => {
    const { query } = validate(req, { query: estimateQuerySchema });
    const ctx = await resolveBillingContext(app, req);
    const wallet = await contextWallet(app, ctx);
    const [estimate, balance] = await Promise.all([
      estimateOp(app.db, query.op, { seconds: query.seconds, count: query.count }),
      getBalance(app.db, wallet.id, { now: app.now() }),
    ]);
    const plan = await getEffectivePlan(app.db, { userId: ctx.userId, teamId: ctx.teamId }, app.now());
    return {
      ...estimate,
      available: balance.available,
      sufficient: balance.available >= estimate.tokens,
      shortfall: Math.max(0, estimate.tokens - balance.available),
      plan: plan.plan,
    };
  });

  /** Token packages with live prices (volume discount, strike-through list price). */
  app.get('/packages', async () => ({ items: await listTokenPackages(app.db) }));

  /** Buy a token package → redirect URL of the payment gateway. */
  app.post('/purchase', { preHandler: app.requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { body } = validate(req, { body: purchaseBodySchema });
    const ctx = await resolveBillingContext(app, req, 'team.billing');
    const r = await startPackageCheckout(app.db, app.payments, {
      userId: ctx.userId,
      teamId: ctx.teamId,
      packageId: body.packageId,
      buyer: body.buyer ?? null,
      callbackUrl: app.env.PAYMENT_CALLBACK_URL,
      mobile: await userPhone(app, ctx.userId),
      vatPercent: await vatPercent(app),
      now: app.now(),
    });
    return { paymentId: r.paymentId, amountRial: r.amountRial, redirectUrl: r.redirectUrl, subtotalRial: r.subtotalRial, vatRial: r.vatRial } satisfies PaymentStartResponse & {
      subtotalRial: number;
      vatRial: number;
    };
  });
};

export default walletRoutes;
