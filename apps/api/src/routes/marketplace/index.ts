import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  approveTemplate,
  archiveTemplate,
  earningsSummary,
  getMarketplaceTemplate,
  hasPurchased,
  listAuthorTemplates,
  listMarketplace,
  listPayouts,
  listPurchases,
  listReviewQueue,
  processPayout,
  purchaseTemplate,
  rejectTemplate,
  requestPayout,
  resubmitTemplate,
  submitTemplate,
  type AuthorEarningRow,
  type MarketplaceTemplateRow,
  type PayoutRequestRow,
} from '@tadvingari/billing';
import { and, eq, schema } from '@tadvingari/db';
import { AppError, idParamSchema, isUuid, TEMPLATE_CATEGORIES, TEMPLATE_KINDS, templateMetaSchema, type TemplateMeta } from '@tadvingari/shared';
import { validate } from '../../lib/validate';
import { contextWallet, resolveBillingContext } from '../wallet/context';

const MAX_SOURCE_BYTES = 256 * 1024;

const slugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{2,48}$/, 'slug: lowercase latin letters, digits and dashes');
const metaInputSchema = z.record(z.string(), z.unknown());
const sourceSchema = z
  .string()
  .max(MAX_SOURCE_BYTES)
  .refine((s) => Buffer.byteLength(s, 'utf8') <= MAX_SOURCE_BYTES, 'source too large');

const submitBodySchema = z.object({
  slug: slugSchema,
  meta: metaInputSchema,
  priceTokens: z.number().int().min(0).max(1000),
  sourceHtml: sourceSchema.optional(),
  packageAssetId: z.uuid().optional(),
  previewAssetId: z.uuid().optional(),
});

const resubmitBodySchema = z.object({
  meta: metaInputSchema.optional(),
  priceTokens: z.number().int().min(0).max(1000).optional(),
  sourceHtml: sourceSchema.optional(),
  packageAssetId: z.uuid().optional(),
  previewAssetId: z.uuid().optional(),
});

const listQuerySchema = z.object({
  q: z.string().max(100).optional(),
  category: z.enum(TEMPLATE_CATEGORIES).optional(),
  kind: z.enum(TEMPLATE_KINDS).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
  offset: z.coerce.number().int().min(0).default(0),
});

const rejectBodySchema = z.object({ reason: z.string().trim().min(3).max(1000) });
const payoutBodySchema = z.object({ iban: z.string().min(10).max(40), accountHolder: z.string().trim().min(2).max(200) });
const payoutActionBodySchema = z.object({
  action: z.enum(['approved', 'rejected', 'paid']),
  note: z.string().max(1000).optional(),
  bankReference: z.string().max(100).optional(),
});
const payoutListQuerySchema = z.object({ status: z.enum(['requested', 'approved', 'paid', 'rejected']).optional() });

/** Validate author-supplied meta; `id` is always the marketplace registry id. */
function parseMeta(slug: string, raw: Record<string, unknown>): Omit<TemplateMeta, 'id'> {
  const parsed = templateMetaSchema.safeParse({ ...raw, id: `mp.${slug}` });
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', {
      messageFa: 'مشخصات قالب کامل یا معتبر نیست.',
      details: { issues: parsed.error.issues.map((i) => ({ path: ['meta', ...i.path].join('.'), message: i.message, code: i.code })) },
    });
  }
  const { id: _id, ...rest } = parsed.data;
  return rest;
}

/** Public listing card (never exposes the template source). */
function listingDto(t: MarketplaceTemplateRow) {
  return {
    id: t.id,
    templateId: t.templateId,
    meta: t.meta,
    priceTokens: t.priceTokens,
    salesCount: t.salesCount,
    previewAssetId: t.previewAssetId,
    authorId: t.authorId,
    publishedAt: t.publishedAt?.toISOString() ?? null,
  };
}

/** Author/admin view. */
function fullDto(t: MarketplaceTemplateRow) {
  return {
    ...listingDto(t),
    status: t.status,
    rejectionReason: t.rejectionReason,
    authorSharePercent: t.authorSharePercent,
    revenueTokens: t.revenueTokens,
    packageAssetId: t.packageAssetId,
    hasSource: Boolean(t.sourceHtml),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

function earningDto(e: AuthorEarningRow) {
  return { ...e, availableAt: e.availableAt?.toISOString() ?? null, createdAt: e.createdAt.toISOString() };
}

function payoutDto(p: PayoutRequestRow) {
  return {
    id: p.id,
    authorId: p.authorId,
    amountRial: p.amountRial,
    iban: p.iban,
    accountHolder: p.accountHolder,
    status: p.status,
    adminNote: p.adminNote,
    bankReference: p.bankReference,
    processedAt: p.processedAt?.toISOString() ?? null,
    createdAt: p.createdAt.toISOString(),
  };
}

/**
 * Route area `marketplace` — designers submit template packages to a review queue, admins
 * approve/reject, users browse and buy with tokens (author gets a revenue share as Rial earnings),
 * authors request payouts. Mounted at `/v1/marketplace`.
 */
const marketplaceRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'marketplace' }));

  async function assertOwnAsset(assetId: string | undefined, userId: string): Promise<void> {
    if (!assetId) return;
    const [row] = await app.db
      .select({ id: schema.assets.id })
      .from(schema.assets)
      .where(and(eq(schema.assets.id, assetId), eq(schema.assets.userId, userId)));
    if (!row) throw new AppError('VALIDATION_ERROR', { messageFa: 'فایل انتخاب‌شده متعلق به شما نیست.', details: { assetId } });
  }

  async function loadTemplate(id: string): Promise<MarketplaceTemplateRow> {
    const t = isUuid(id) ? await getMarketplaceTemplate(app.db, id) : null;
    if (!t) throw new AppError('NOT_FOUND', { messageFa: 'قالب پیدا نشد.' });
    return t;
  }

  // --- Public listing ---------------------------------------------------------------------

  app.get('/templates', async (req) => {
    const { query } = validate(req, { query: listQuerySchema });
    const r = await listMarketplace(app.db, query);
    return { items: r.items.map(listingDto), total: r.total };
  });

  app.get('/templates/:id', { preHandler: app.optionalUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const t = await loadTemplate(params.id);
    const user = req.user;
    const privileged = user && (user.id === t.authorId || user.role === 'admin');
    if (t.status !== 'approved' && !privileged) throw new AppError('NOT_FOUND', { messageFa: 'قالب پیدا نشد.' });
    const purchased = user ? await hasPurchased(app.db, t.id, user.id) : false;
    return { ...(privileged ? fullDto(t) : listingDto(t)), purchased };
  });

  /** Template source for buyers, the author and admins (reviewers). */
  app.get('/templates/:id/source', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const t = await loadTemplate(params.id);
    const user = req.user!;
    const allowed = user.id === t.authorId || user.role === 'admin' || (await hasPurchased(app.db, t.id, user.id));
    if (!allowed) throw new AppError('FORBIDDEN', { messageFa: 'برای استفاده از این قالب ابتدا آن را بخرید.' });
    return { id: t.id, templateId: t.templateId, meta: t.meta, sourceHtml: t.sourceHtml, packageAssetId: t.packageAssetId };
  });

  // --- Authors ----------------------------------------------------------------------------

  app.post('/templates', { preHandler: app.requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { body } = validate(req, { body: submitBodySchema });
    const meta = parseMeta(body.slug, body.meta);
    await assertOwnAsset(body.packageAssetId, req.user!.id);
    await assertOwnAsset(body.previewAssetId, req.user!.id);
    const t = await submitTemplate(app.db, {
      authorId: req.user!.id,
      slug: body.slug,
      meta,
      priceTokens: body.priceTokens,
      sourceHtml: body.sourceHtml ?? null,
      packageAssetId: body.packageAssetId ?? null,
      previewAssetId: body.previewAssetId ?? null,
      now: app.now(),
    });
    return reply.status(201).send(fullDto(t));
  });

  app.put('/templates/:id', { preHandler: app.requireUser }, async (req) => {
    const { params, body } = validate(req, { params: idParamSchema, body: resubmitBodySchema });
    const existing = await loadTemplate(params.id);
    if (existing.authorId !== req.user!.id) throw new AppError('NOT_FOUND', { messageFa: 'قالب پیدا نشد.' });
    await assertOwnAsset(body.packageAssetId, req.user!.id);
    await assertOwnAsset(body.previewAssetId, req.user!.id);
    const t = await resubmitTemplate(app.db, {
      id: existing.id,
      authorId: req.user!.id,
      ...(body.meta ? { meta: parseMeta(existing.templateId.replace(/^mp\./, ''), body.meta) } : {}),
      ...(body.priceTokens !== undefined ? { priceTokens: body.priceTokens } : {}),
      ...(body.sourceHtml !== undefined ? { sourceHtml: body.sourceHtml } : {}),
      ...(body.packageAssetId !== undefined ? { packageAssetId: body.packageAssetId } : {}),
      ...(body.previewAssetId !== undefined ? { previewAssetId: body.previewAssetId } : {}),
    });
    return fullDto(t);
  });

  app.delete('/templates/:id', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    await loadTemplate(params.id);
    return fullDto(await archiveTemplate(app.db, { id: params.id, actorId: req.user!.id, isAdmin: req.user!.role === 'admin' }));
  });

  app.get('/mine', { preHandler: app.requireUser }, async (req) => ({ items: (await listAuthorTemplates(app.db, req.user!.id)).map(fullDto) }));

  app.get('/earnings', { preHandler: app.requireUser }, async (req) => {
    const summary = await earningsSummary(app.db, req.user!.id, app.now());
    const rows = await app.db.select().from(schema.authorEarnings).where(eq(schema.authorEarnings.authorId, req.user!.id));
    return { summary, items: rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 200).map(earningDto) };
  });

  app.post('/payouts', { preHandler: app.requireUser, config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { body } = validate(req, { body: payoutBodySchema });
    const p = await requestPayout(app.db, { authorId: req.user!.id, iban: body.iban, accountHolder: body.accountHolder, now: app.now() });
    return reply.status(201).send(payoutDto(p));
  });

  app.get('/payouts', { preHandler: app.requireUser }, async (req) => ({ items: (await listPayouts(app.db, { authorId: req.user!.id })).map(payoutDto) }));

  // --- Buyers -----------------------------------------------------------------------------

  /** Buy with tokens from the personal wallet, or the team wallet with `X-Team-Id`. */
  app.post('/templates/:id/purchase', { preHandler: app.requireUser }, async (req, reply) => {
    const { params } = validate(req, { params: idParamSchema });
    const t = await loadTemplate(params.id);
    const ctx = await resolveBillingContext(app, req, 'wallet.spend');
    const wallet = await contextWallet(app, ctx);
    const r = await purchaseTemplate(app.db, { marketplaceTemplateId: t.id, buyerId: ctx.userId, teamId: ctx.teamId, walletId: wallet.id, now: app.now() });
    return reply.status(201).send({
      purchaseId: r.purchase.id,
      marketplaceTemplateId: t.id,
      templateId: t.templateId,
      priceTokens: r.purchase.priceTokens,
      balanceAfter: r.balanceAfter,
    });
  });

  app.get('/purchases', { preHandler: app.requireUser }, async (req) => ({
    items: (await listPurchases(app.db, req.user!.id)).map((p) => ({
      id: p.id,
      priceTokens: p.priceTokens,
      teamId: p.teamId,
      createdAt: p.createdAt.toISOString(),
      template: listingDto(p.template),
    })),
  }));

  // --- Admin review & payouts ---------------------------------------------------------------

  app.get('/review', { preHandler: app.requireAdmin }, async () => ({ items: (await listReviewQueue(app.db)).map(fullDto) }));

  app.post('/templates/:id/approve', { preHandler: app.requireAdmin }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    await loadTemplate(params.id);
    return fullDto(await approveTemplate(app.db, { id: params.id, adminId: req.user!.id, now: app.now() }));
  });

  app.post('/templates/:id/reject', { preHandler: app.requireAdmin }, async (req) => {
    const { params, body } = validate(req, { params: idParamSchema, body: rejectBodySchema });
    await loadTemplate(params.id);
    return fullDto(await rejectTemplate(app.db, { id: params.id, adminId: req.user!.id, reason: body.reason, now: app.now() }));
  });

  app.get('/admin/payouts', { preHandler: app.requireAdmin }, async (req) => {
    const { query } = validate(req, { query: payoutListQuerySchema });
    return { items: (await listPayouts(app.db, { status: query.status })).map(payoutDto) };
  });

  app.post('/admin/payouts/:id', { preHandler: app.requireAdmin }, async (req) => {
    const { params, body } = validate(req, { params: idParamSchema, body: payoutActionBodySchema });
    if (!isUuid(params.id)) throw new AppError('NOT_FOUND');
    return payoutDto(
      await processPayout(app.db, { id: params.id, adminId: req.user!.id, action: body.action, note: body.note, bankReference: body.bankReference, now: app.now() }),
    );
  });
};

export default marketplaceRoutes;
