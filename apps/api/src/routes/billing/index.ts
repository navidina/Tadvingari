import type { FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  cancelSubscription,
  getEffectivePlan,
  getPricingHistory,
  getRenderQuota,
  getTokenPricing,
  grossMarginReport,
  listPayments,
  listSubscriptions,
  listTokenPackages,
  pricingReview,
  acknowledgePricingReview,
  queuePriority,
  resumeSubscription,
  setPricingConfig,
  startPackageCheckout,
  startSubscriptionCheckout,
  type SubscriptionRow,
} from '@tadvingari/billing';
import {
  AppError,
  idParamSchema,
  invoiceBuyerSchema,
  OP_COSTS,
  purchaseTokensBodySchema,
  subscribeBodySchema,
  TOKEN_OPS,
  type PaymentStartResponse,
} from '@tadvingari/shared';
import { validate } from '../../lib/validate';
import { auditFromRequest, writeAudit } from '../../services/audit';
import { paymentToDto, resolveBillingContext, userPhone, vatPercent } from '../wallet/context';

export function subscriptionToDto(s: SubscriptionRow) {
  return {
    id: s.id,
    ownerType: s.ownerType,
    teamId: s.teamId,
    planId: s.planId,
    period: s.period,
    status: s.status,
    currentPeriodStart: s.currentPeriodStart.toISOString(),
    currentPeriodEnd: s.currentPeriodEnd.toISOString(),
    cancelAtPeriodEnd: s.cancelAtPeriodEnd,
    canceledAt: s.canceledAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
  };
}

type StartResponse = PaymentStartResponse & { subtotalRial: number; vatRial: number };

const subscribeSchema = subscribeBodySchema.extend({ buyer: invoiceBuyerSchema.optional() });
const checkoutSchema = purchaseTokensBodySchema.extend({ buyer: invoiceBuyerSchema.optional() });

/** POST handler body shared by `/v1/billing/subscribe` and `/v1/plans/subscribe`. */
export async function handleSubscribe(app: FastifyInstance, req: FastifyRequest): Promise<StartResponse> {
  const { body } = validate(req, { body: subscribeSchema });
  const ctx = await resolveBillingContext(app, req, 'team.billing');
  // Pro is personal-only; Business can be bought personally or for a team (shared wallet).
  if (ctx.teamId && body.planId !== 'business') {
    throw new AppError('BAD_REQUEST', { messageFa: 'برای تیم فقط پلن کسب‌وکار قابل خرید است.' });
  }
  const r = await startSubscriptionCheckout(app.db, app.payments, {
    userId: ctx.userId,
    teamId: ctx.teamId,
    planId: body.planId,
    period: body.period,
    buyer: body.buyer ?? null,
    callbackUrl: app.env.PAYMENT_CALLBACK_URL,
    mobile: await userPhone(app, ctx.userId),
    vatPercent: await vatPercent(app),
    now: app.now(),
  });
  return { paymentId: r.paymentId, amountRial: r.amountRial, redirectUrl: r.redirectUrl, subtotalRial: r.subtotalRial, vatRial: r.vatRial };
}

const marginQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const pricingConfigBodySchema = z.object({ value: z.unknown().refine((v) => v !== undefined, 'value is required') });
const pricingKeyParamsSchema = z.object({ key: z.string().regex(/^[a-z0-9_]{2,64}$/) });
const NUMERIC_PRICING_KEYS = new Set(['fx_rate_rial_per_usd', 'fx_buffer', 'margin', 'token_cost_usd', 'vat_percent', 'marketplace_author_share_percent', 'marketplace_earning_hold_days', 'marketplace_min_payout_rial', 'hd_export_tokens_per_minute']);

/**
 * Route area `billing` — subscriptions, token package checkout, plan entitlements, public token
 * pricing, payment history, and admin pricing/margin tools. Mounted at `/v1/billing`.
 */
const billingRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'billing' }));

  /** Public: current token price and per-op costs (shown before any operation). */
  app.get('/pricing', async () => {
    const pricing = await getTokenPricing(app.db);
    return {
      pricePerTokenRial: pricing.pricePerTokenRial,
      ops: TOKEN_OPS.map((op) => ({ op, tokens: OP_COSTS[op].tokens, unit: OP_COSTS[op].unit, labelFa: OP_COSTS[op].labelFa, unitLabelFa: OP_COSTS[op].unitLabelFa })),
    };
  });

  app.get('/packages', async () => ({ items: await listTokenPackages(app.db) }));

  /** Effective plan, entitlements, render quota and queue priority of the context. */
  app.get('/entitlements', { preHandler: app.requireUser }, async (req) => {
    const ctx = await resolveBillingContext(app, req);
    const now = app.now();
    const eff = await getEffectivePlan(app.db, { userId: ctx.userId, teamId: ctx.teamId }, now);
    const quota = await getRenderQuota(app.db, { userId: ctx.userId, teamId: ctx.teamId }, now);
    return {
      plan: eff.plan,
      entitlements: eff.entitlements,
      subscriptionId: eff.subscriptionId,
      periodEnd: eff.periodEnd?.toISOString() ?? null,
      renderQuota: quota,
      priority: queuePriority(eff.entitlements),
      teamId: ctx.teamId,
    };
  });

  app.get('/subscriptions', { preHandler: app.requireUser }, async (req) => {
    const ctx = await resolveBillingContext(app, req);
    return { items: (await listSubscriptions(app.db, ctx.owner)).map(subscriptionToDto) };
  });

  app.post('/subscriptions/:id/cancel', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const ctx = await resolveBillingContext(app, req, 'team.billing');
    return subscriptionToDto(await cancelSubscription(app.db, { subscriptionId: params.id, owner: ctx.owner, now: app.now() }));
  });

  app.post('/subscriptions/:id/resume', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const ctx = await resolveBillingContext(app, req, 'team.billing');
    return subscriptionToDto(await resumeSubscription(app.db, { subscriptionId: params.id, owner: ctx.owner, now: app.now() }));
  });

  app.post('/subscribe', { preHandler: app.requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => handleSubscribe(app, req));

  /** Token package checkout → gateway redirect. */
  app.post('/checkout', { preHandler: app.requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req): Promise<StartResponse> => {
    const { body } = validate(req, { body: checkoutSchema });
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
    return { paymentId: r.paymentId, amountRial: r.amountRial, redirectUrl: r.redirectUrl, subtotalRial: r.subtotalRial, vatRial: r.vatRial };
  });

  app.get('/payments', { preHandler: app.requireUser }, async (req) => {
    const ctx = await resolveBillingContext(app, req, 'team.billing');
    return { items: (await listPayments(app.db, { userId: ctx.userId, teamId: ctx.teamId }, { limit: 100 })).map(paymentToDto) };
  });

  // --- Admin: pricing review, config, margin KPI -------------------------------------------

  app.get('/admin/margin', { preHandler: app.requireAdmin }, async (req) => {
    const { query } = validate(req, { query: marginQuerySchema });
    const to = query.to ?? app.now();
    const from = query.from ?? new Date(to.getTime() - 30 * 86_400_000);
    const r = await grossMarginReport(app.db, { from, to });
    return { ...r, from: r.from.toISOString(), to: r.to.toISOString() };
  });

  app.get('/admin/pricing-review', { preHandler: app.requireAdmin }, async () => pricingReview(app.db, app.now()));

  /** Monthly review sign-off (roadmap: «نرخ‌ها ماهانه بازبینی شوند»). */
  app.post('/admin/pricing-review/ack', { preHandler: app.requireAdmin }, async (req) => {
    const { body } = validate(req, { body: z.object({ note: z.string().trim().max(500).optional() }).default({}) });
    const review = await acknowledgePricingReview(app.db, { reviewedById: req.user!.id, now: app.now() });
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.pricing_reviewed', targetType: 'pricing_config', targetId: 'pricing_last_reviewed_at', meta: { note: body.note ?? null } }));
    return { review };
  });

  app.get('/admin/pricing-history', { preHandler: app.requireAdmin }, async (req) => {
    const { query } = validate(req, { query: z.object({ key: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }) });
    const rows = await getPricingHistory(app.db, query);
    return { items: rows.map((r) => ({ ...r, changedAt: r.changedAt.toISOString() })) };
  });

  app.put('/admin/pricing-config/:key', { preHandler: app.requireAdmin }, async (req) => {
    const { params, body } = validate(req, { params: pricingKeyParamsSchema, body: pricingConfigBodySchema });
    if (NUMERIC_PRICING_KEYS.has(params.key) && (typeof body.value !== 'number' || !Number.isFinite(body.value) || body.value < 0)) {
      throw new AppError('VALIDATION_ERROR', { messageFa: 'مقدار باید عددی نامنفی باشد.', details: { key: params.key } });
    }
    await setPricingConfig(app.db, { key: params.key, value: body.value, changedById: req.user!.id });
    return { ok: true as const, key: params.key, value: body.value };
  });
};

export default billingRoutes;
