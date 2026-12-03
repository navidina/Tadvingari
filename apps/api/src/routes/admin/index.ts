import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getPricingHistory, getTokenPricing, isValidIranIban, normalizeIban, PRICING_KEYS, readPricingConfig, recomputePackagePrices, setPricingConfig } from '@tadvingari/billing';
import { and, asc, desc, eq, gte, ilike, isNull, lt, or, schema, sql } from '@tadvingari/db';
import { AppError, iranMobileSchema, JOB_STATUSES, JOB_TYPES, languageSchema, opCostOverridesSchema, PLAN_IDS, type OkResponse, type PlanEntitlements } from '@tadvingari/shared';
import { validate } from '../../lib/validate';
import { anonymizeAccount, processAccountDeletions } from '../../services/account-deletion';
import { adjustTokens, jobsOverview, searchUsers, userDetail } from '../../services/admin';
import { auditFromRequest, writeAudit } from '../../services/audit';
import { correctionSummary, listCorrectionSamples } from '../../services/caption-corrections';
import { computeKpis } from '../../services/kpi';
import {
  AFFILIATE_CODE_RE,
  affiliatePayoutReport,
  affiliateSummary,
  affiliateToDto,
  approveDueCommissions,
  listCommissions,
  markCommissionsPaid,
  normalizeReferralCode,
  REFERRAL_CONFIG_KEYS,
  resolveReferralCode,
} from '../../services/referrals';
import { ABUSE_REASONS, ABUSE_STATUSES, ABUSE_TARGETS, listReports, reportCounts, reportToDto, transitionReport } from '../../services/reports';
import { revokeAllSessions } from '../../services/sessions';

// --- Pricing config validation ----------------------------------------------------------------

const positive = z.number().finite().positive();
const nonNegInt = z.number().int().min(0);

/** Every editable pricing_config key with its value schema and Persian label. */
export const PRICING_CONFIG_SCHEMAS: Record<string, { schema: z.ZodType; labelFa: string; affectsTokenPrice?: boolean }> = {
  [PRICING_KEYS.fxRate]: { schema: positive.max(1e9), labelFa: 'نرخ دلار (ریال)', affectsTokenPrice: true },
  [PRICING_KEYS.fxBuffer]: { schema: z.number().min(0).max(5), labelFa: 'بافر نوسان ارز', affectsTokenPrice: true },
  [PRICING_KEYS.margin]: { schema: positive.max(50), labelFa: 'ضریب حاشیهٔ سود', affectsTokenPrice: true },
  [PRICING_KEYS.costUsdPerToken]: { schema: positive.max(100), labelFa: 'هزینهٔ دلاری هر توکن', affectsTokenPrice: true },
  [PRICING_KEYS.opCosts]: { schema: opCostOverridesSchema, labelFa: 'هزینهٔ توکنی عملیات‌ها' },
  [PRICING_KEYS.providerUsdCosts]: { schema: z.record(z.string().min(1).max(80), z.number().min(0).max(1000)), labelFa: 'هزینهٔ دلاری ارائه‌دهندگان' },
  [PRICING_KEYS.vatPercent]: { schema: z.number().min(0).max(100), labelFa: 'درصد مالیات بر ارزش افزوده' },
  [PRICING_KEYS.marketplaceAuthorShare]: { schema: z.number().min(0).max(100), labelFa: 'سهم سازندهٔ قالب (درصد)' },
  [PRICING_KEYS.marketplaceHoldDays]: { schema: nonNegInt.max(365), labelFa: 'مهلت نگه‌داشت درآمد بازارچه (روز)' },
  [PRICING_KEYS.marketplaceMinPayoutRial]: { schema: nonNegInt, labelFa: 'حداقل تسویهٔ بازارچه (ریال)' },
  [PRICING_KEYS.hdExportTokensPerMinute]: { schema: nonNegInt.max(1000), labelFa: 'توکن خروجی ۱۰۸۰p در دقیقه' },
  [REFERRAL_CONFIG_KEYS.referrerTokens]: { schema: nonNegInt.max(10_000), labelFa: 'پاداش معرف (توکن)' },
  [REFERRAL_CONFIG_KEYS.refereeTokens]: { schema: nonNegInt.max(10_000), labelFa: 'هدیهٔ عضو جدید (توکن)' },
  [REFERRAL_CONFIG_KEYS.bonusExpiryDays]: { schema: z.number().int().min(1).max(3650), labelFa: 'انقضای توکن‌های معرفی (روز)' },
  [REFERRAL_CONFIG_KEYS.affiliateHoldDays]: { schema: nonNegInt.max(365), labelFa: 'مهلت تأیید کمیسیون همکاری (روز)' },
};

// --- Schemas -----------------------------------------------------------------------------------

const idParams = z.object({ id: z.uuid() });
const pageQuery = { limit: z.coerce.number().int().min(1).max(200).default(50), before: z.coerce.date().optional() };
const adjustSchema = z.object({
  amount: z.number().int().refine((n) => n !== 0, 'must be non-zero').refine((n) => Math.abs(n) <= 1_000_000, 'too large'),
  reason: z.string().trim().min(3).max(500),
  expiresInDays: z.number().int().min(1).max(3650).optional(),
  idempotencyKey: z.string().trim().min(8).max(100).optional(),
});

const entitlementsPatchSchema = z
  .object({
    maxQuality: z.enum(['720p', '1080p']),
    watermark: z.boolean(),
    renderMinutesPerMonth: z.number().int().min(0).max(100_000),
    monthlyTokens: z.number().int().min(0).max(1_000_000),
    premiumTemplates: z.boolean(),
    priorityQueue: z.boolean(),
    maxUploadSeconds: z.number().int().min(1).max(86_400),
    maxUploadBytes: z.number().int().min(1),
    storageBytes: z.number().int().min(0),
    teams: z.boolean(),
    maxTeamMembers: z.number().int().min(1).max(1000),
    brandKit: z.boolean(),
    apiAccess: z.boolean(),
    sharedWallet: z.boolean(),
    versionHistoryDays: z.number().int().min(0).max(3650),
  })
  .partial()
  .strict();

const planPatchSchema = z
  .object({
    nameFa: z.string().trim().min(1).max(60),
    descriptionFa: z.string().trim().max(500),
    featuresFa: z.array(z.string().trim().min(1).max(120)).max(20),
    priceMonthlyRial: z.number().int().min(0),
    priceYearlyRial: z.number().int().min(0),
    monthlyTokens: z.number().int().min(0).max(1_000_000),
    entitlements: entitlementsPatchSchema,
    active: z.boolean(),
    sortOrder: z.number().int().min(0).max(1000),
  })
  .partial()
  .strict();

const packageBase = {
  nameFa: z.string().trim().min(1).max(60),
  tokens: z.number().int().min(1).max(1_000_000),
  discountPercent: z.number().min(0).max(90),
  expiresInDays: z.number().int().min(1).max(3650),
  active: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
};
const packageCreateSchema = z
  .object({ id: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,31}$/), ...packageBase })
  .partial({ discountPercent: true, expiresInDays: true, active: true, sortOrder: true })
  .strict();
const packagePatchSchema = z.object(packageBase).partial().strict();

const affiliateCreateSchema = z.object({
  userId: z.uuid().optional(),
  phone: iranMobileSchema.optional(),
  displayName: z.string().trim().min(2).max(80),
  code: z.string().trim().min(3).max(32),
  commissionPercent: z.number().min(0).max(90).default(20),
  commissionDays: z.number().int().min(1).max(3650).default(365),
  instagramHandle: z.string().trim().max(40).optional(),
  iban: z.string().trim().max(40).optional(),
  status: z.enum(['active', 'paused', 'terminated']).default('active'),
});
const affiliatePatchSchema = z
  .object({
    displayName: z.string().trim().min(2).max(80),
    commissionPercent: z.number().min(0).max(90),
    commissionDays: z.number().int().min(1).max(3650),
    instagramHandle: z.string().trim().max(40).nullable(),
    iban: z.string().trim().max(40).nullable(),
    status: z.enum(['active', 'paused', 'terminated']),
  })
  .partial()
  .strict();

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  // Neutralize spreadsheet formulas.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Route area `admin` — admin console (every route requires a DB-verified admin): users, token
 * adjustments, pricing config with history, plans and token packages, abuse reports, jobs overview,
 * KPI dashboard, audit log, waitlist, affiliates and maintenance. Mounted at `/v1/admin`.
 */
const adminRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'admin' }));

  // Every route below this hook requires an admin.
  app.addHook('preHandler', async (req, reply) => {
    if (req.routeOptions.url?.endsWith('/_health')) return;
    await app.requireAdmin.call(app, req, reply);
  });

  // --- Dashboard ---------------------------------------------------------------------------------

  app.get('/kpis', async (req) => {
    const { query } = validate(req, { query: z.object({ asOf: z.coerce.date().optional() }) });
    return computeKpis(app.db, query.asOf ?? app.now());
  });

  app.get('/summary', async () => {
    const now = app.now();
    const [users] = await app.db
      .select({
        total: sql<number>`count(*) FILTER (WHERE ${schema.users.status} <> 'deleted')::int`,
        suspended: sql<number>`count(*) FILTER (WHERE ${schema.users.status} = 'suspended')::int`,
        newToday: sql<number>`count(*) FILTER (WHERE ${schema.users.createdAt} >= ${new Date(now.getTime() - 86_400_000)})::int`,
      })
      .from(schema.users);
    const [teams] = await app.db.select({ n: sql<number>`count(*)::int` }).from(schema.teams).where(isNull(schema.teams.deletedAt));
    return { users, teams: teams?.n ?? 0, reports: await reportCounts(app.db), jobs: (await jobsOverview(app.db, now, 24)).backlog };
  });

  // --- Users ---------------------------------------------------------------------------------------

  app.get('/users', async (req) => {
    const { query } = validate(req, {
      query: z.object({
        q: z.string().trim().max(100).optional(),
        status: z.enum(['active', 'suspended', 'deleted']).optional(),
        role: z.enum(['user', 'admin']).optional(),
        plan: z.enum(PLAN_IDS).optional(),
        ...pageQuery,
      }),
    });
    const items = await searchUsers(app.db, { ...query, limit: query.limit + 1 });
    const page = items.slice(0, query.limit);
    return { items: page, nextBefore: items.length > query.limit ? page[page.length - 1]!.createdAt : null };
  });

  app.get('/users/:id', async (req) => {
    const { params } = validate(req, { params: idParams });
    return userDetail(app.db, params.id, app.now());
  });

  app.patch('/users/:id', async (req) => {
    const { params, body } = validate(req, {
      params: idParams,
      body: z.object({ status: z.enum(['active', 'suspended']).optional(), role: z.enum(['user', 'admin']).optional(), plan: z.enum(PLAN_IDS).optional() }).strict(),
    });
    if (params.id === req.user!.id && (body.role === 'user' || body.status === 'suspended')) {
      throw new AppError('CONFLICT', { messageFa: 'نمی‌توانید دسترسی مدیریتی خودتان را بگیرید.' });
    }
    const [before] = await app.db.select().from(schema.users).where(eq(schema.users.id, params.id));
    if (!before) throw new AppError('NOT_FOUND', { messageFa: 'کاربر پیدا نشد.' });
    if (before.status === 'deleted') throw new AppError('CONFLICT', { messageFa: 'این حساب حذف شده است.' });
    const patch: Partial<typeof schema.users.$inferInsert> = {};
    if (body.status) patch.status = body.status;
    if (body.role) patch.role = body.role;
    if (body.plan) patch.plan = body.plan;
    if (Object.keys(patch).length === 0) return userDetail(app.db, params.id, app.now());
    await app.db.update(schema.users).set(patch).where(eq(schema.users.id, params.id));
    if (body.status === 'suspended' || (body.role === 'user' && before.role === 'admin')) await revokeAllSessions(app.db, params.id, app.now());
    await writeAudit(
      app.db,
      auditFromRequest(req, { action: 'admin.user_updated', targetType: 'user', targetId: params.id, meta: { before: { status: before.status, role: before.role, plan: before.plan }, after: body } }),
    );
    return userDetail(app.db, params.id, app.now());
  });

  app.post('/users/:id/tokens', async (req) => {
    const { params, body } = validate(req, { params: idParams, body: adjustSchema });
    const [u] = await app.db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, params.id));
    if (!u) throw new AppError('NOT_FOUND', { messageFa: 'کاربر پیدا نشد.' });
    return adjustTokens(app.db, { owner: { type: 'user', userId: params.id }, ...body, adminId: req.user!.id, ip: req.ip, now: app.now() });
  });

  app.post('/users/:id/anonymize', async (req): Promise<OkResponse> => {
    const { params } = validate(req, { params: idParams });
    if (params.id === req.user!.id) throw new AppError('CONFLICT', { messageFa: 'نمی‌توانید حساب خودتان را حذف کنید.' });
    await anonymizeAccount(app.db, params.id, app.now(), { type: 'admin', id: req.user!.id });
    return { ok: true };
  });

  // --- Teams ---------------------------------------------------------------------------------------

  app.get('/teams', async (req) => {
    const { query } = validate(req, { query: z.object({ q: z.string().trim().max(100).optional(), ...pageQuery }) });
    const like = query.q ? `%${query.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;
    const rows = await app.db
      .select({
        team: schema.teams,
        members: sql<number>`(SELECT count(*)::int FROM team_members tm WHERE tm.team_id = ${schema.teams.id})`,
        balance: schema.wallets.balance,
      })
      .from(schema.teams)
      .leftJoin(schema.wallets, eq(schema.wallets.teamId, schema.teams.id))
      .where(and(isNull(schema.teams.deletedAt), like ? ilike(schema.teams.name, like) : undefined, query.before ? lt(schema.teams.createdAt, query.before) : undefined))
      .orderBy(desc(schema.teams.createdAt))
      .limit(query.limit);
    return {
      items: rows.map((r) => ({ id: r.team.id, name: r.team.name, ownerId: r.team.ownerId, plan: r.team.plan, members: r.members, tokens: r.balance, createdAt: r.team.createdAt.toISOString() })),
    };
  });

  app.post('/teams/:id/tokens', async (req) => {
    const { params, body } = validate(req, { params: idParams, body: adjustSchema });
    const [t] = await app.db.select({ id: schema.teams.id }).from(schema.teams).where(and(eq(schema.teams.id, params.id), isNull(schema.teams.deletedAt)));
    if (!t) throw new AppError('NOT_FOUND', { messageFa: 'تیم پیدا نشد.' });
    return adjustTokens(app.db, { owner: { type: 'team', teamId: params.id }, ...body, adminId: req.user!.id, ip: req.ip, now: app.now() });
  });

  // --- Pricing config ---------------------------------------------------------------------------

  app.get('/pricing', async () => {
    const map = await readPricingConfig(app.db);
    const pricing = await getTokenPricing(app.db);
    return {
      tokenPricing: pricing,
      keys: Object.entries(PRICING_CONFIG_SCHEMAS).map(([key, def]) => ({ key, labelFa: def.labelFa, value: map.has(key) ? map.get(key) : null, affectsTokenPrice: Boolean(def.affectsTokenPrice) })),
    };
  });

  app.put('/pricing/:key', async (req) => {
    const { params, body } = validate(req, { params: z.object({ key: z.string().max(64) }), body: z.object({ value: z.unknown(), description: z.string().trim().max(300).optional() }) });
    const def = PRICING_CONFIG_SCHEMAS[params.key];
    if (!def) throw new AppError('NOT_FOUND', { messageFa: 'این کلید قیمت‌گذاری وجود ندارد.', details: { key: params.key, allowed: Object.keys(PRICING_CONFIG_SCHEMAS) } });
    const parsed = def.schema.safeParse(body.value);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', { messageFa: `مقدار «${def.labelFa}» معتبر نیست.`, details: { issues: parsed.error.issues.map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message, code: i.code })) } });
    }
    const before = await getTokenPricing(app.db);
    await setPricingConfig(app.db, { key: params.key, value: parsed.data, changedById: req.user!.id, description: body.description });
    let packagesRepriced = 0;
    if (def.affectsTokenPrice) packagesRepriced = await recomputePackagePrices(app.db);
    const after = await getTokenPricing(app.db);
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.pricing_config_set', targetType: 'pricing_config', targetId: params.key, meta: { value: parsed.data, tokenPriceBefore: before.pricePerTokenRial, tokenPriceAfter: after.pricePerTokenRial } }));
    return { key: params.key, value: parsed.data, tokenPricing: after, packagesRepriced };
  });

  app.get('/pricing/history', async (req) => {
    const { query } = validate(req, { query: z.object({ key: z.string().max(64).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }) });
    const rows = await getPricingHistory(app.db, query);
    return { items: rows.map((r) => ({ ...r, changedAt: r.changedAt.toISOString() })) };
  });

  // --- Plans & packages -------------------------------------------------------------------------

  app.get('/plans', async () => ({ items: await app.db.select().from(schema.plans).orderBy(asc(schema.plans.sortOrder)) }));

  app.patch('/plans/:id', async (req) => {
    const { params, body } = validate(req, { params: z.object({ id: z.enum(PLAN_IDS) }), body: planPatchSchema });
    const [plan] = await app.db.select().from(schema.plans).where(eq(schema.plans.id, params.id));
    if (!plan) throw new AppError('NOT_FOUND', { messageFa: 'پلن پیدا نشد.' });
    const { entitlements, ...rest } = body;
    const patch: Partial<typeof schema.plans.$inferInsert> = { ...rest };
    if (entitlements) patch.entitlements = { ...plan.entitlements, ...entitlements } as PlanEntitlements;
    if (body.monthlyTokens !== undefined) patch.entitlements = { ...(patch.entitlements ?? plan.entitlements), monthlyTokens: body.monthlyTokens } as PlanEntitlements;
    if (Object.keys(patch).length === 0) return { plan };
    const [updated] = await app.db.update(schema.plans).set(patch).where(eq(schema.plans.id, params.id)).returning();
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.plan_updated', targetType: 'plan', targetId: params.id, meta: { patch: body } }));
    return { plan: updated };
  });

  app.get('/packages', async () => {
    const pricing = await getTokenPricing(app.db);
    const rows = await app.db.select().from(schema.tokenPackages).orderBy(asc(schema.tokenPackages.sortOrder), asc(schema.tokenPackages.tokens));
    return { tokenPriceRial: pricing.pricePerTokenRial, items: rows };
  });

  app.post('/packages', async (req, reply) => {
    const { body } = validate(req, { body: packageCreateSchema });
    const [exists] = await app.db.select({ id: schema.tokenPackages.id }).from(schema.tokenPackages).where(eq(schema.tokenPackages.id, body.id));
    if (exists) throw new AppError('ALREADY_EXISTS', { messageFa: 'بسته‌ای با این شناسه وجود دارد.' });
    await app.db.insert(schema.tokenPackages).values({ ...body, priceRial: 0 });
    await recomputePackagePrices(app.db);
    const [row] = await app.db.select().from(schema.tokenPackages).where(eq(schema.tokenPackages.id, body.id));
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.package_created', targetType: 'token_package', targetId: body.id, meta: { ...body } }));
    return reply.status(201).send({ package: row });
  });

  app.patch('/packages/:id', async (req) => {
    const { params, body } = validate(req, { params: z.object({ id: z.string().max(32) }), body: packagePatchSchema });
    const [row] = await app.db.update(schema.tokenPackages).set(body).where(eq(schema.tokenPackages.id, params.id)).returning();
    if (!row) throw new AppError('NOT_FOUND', { messageFa: 'بسته پیدا نشد.' });
    if (body.tokens !== undefined || body.discountPercent !== undefined) await recomputePackagePrices(app.db);
    const [fresh] = await app.db.select().from(schema.tokenPackages).where(eq(schema.tokenPackages.id, params.id));
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.package_updated', targetType: 'token_package', targetId: params.id, meta: { patch: body } }));
    return { package: fresh };
  });

  // --- Abuse reports ------------------------------------------------------------------------------

  app.get('/reports', async (req) => {
    const { query } = validate(req, {
      query: z.object({ status: z.enum(ABUSE_STATUSES).optional(), reason: z.enum(ABUSE_REASONS).optional(), targetType: z.enum(ABUSE_TARGETS).optional(), ...pageQuery }),
    });
    const rows = await listReports(app.db, query);
    return { items: rows.map((r) => reportToDto(r, { admin: true })), counts: await reportCounts(app.db) };
  });

  app.get('/reports/:id', async (req) => {
    const { params } = validate(req, { params: idParams });
    const [r] = await app.db.select().from(schema.abuseReports).where(eq(schema.abuseReports.id, params.id));
    if (!r) throw new AppError('NOT_FOUND', { messageFa: 'گزارش پیدا نشد.' });
    const related = await app.db
      .select({ id: schema.abuseReports.id, status: schema.abuseReports.status, reason: schema.abuseReports.reason, createdAt: schema.abuseReports.createdAt })
      .from(schema.abuseReports)
      .where(and(eq(schema.abuseReports.targetType, r.targetType), eq(schema.abuseReports.targetId, r.targetId)))
      .orderBy(desc(schema.abuseReports.createdAt))
      .limit(20);
    return { report: reportToDto(r, { admin: true }), relatedReports: related.filter((x) => x.id !== r.id).map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })) };
  });

  app.post('/reports/:id/transition', async (req) => {
    const { params, body } = validate(req, {
      params: idParams,
      body: z.object({ status: z.enum(ABUSE_STATUSES), note: z.string().trim().max(2000).optional(), action: z.enum(['none', 'takedown']).default('none') }),
    });
    const r = await transitionReport(app.db, { id: params.id, adminId: req.user!.id, status: body.status, note: body.note ?? null, action: body.action, ip: req.ip, now: app.now() });
    return { report: reportToDto(r.report, { admin: true }), takedown: r.takedown };
  });

  // --- Jobs ----------------------------------------------------------------------------------------

  app.get('/jobs/overview', async (req) => {
    const { query } = validate(req, { query: z.object({ hours: z.coerce.number().int().min(1).max(24 * 90).default(24) }) });
    return jobsOverview(app.db, app.now(), query.hours);
  });

  app.get('/jobs', async (req) => {
    const { query } = validate(req, { query: z.object({ status: z.enum(JOB_STATUSES).optional(), type: z.enum(JOB_TYPES).optional(), userId: z.uuid().optional(), teamId: z.uuid().optional(), ...pageQuery }) });
    const j = schema.jobs;
    const rows = await app.db
      .select({
        id: j.id,
        type: j.type,
        status: j.status,
        progress: j.progress,
        userId: j.userId,
        teamId: j.teamId,
        apiKeyId: j.apiKeyId,
        tokensReserved: j.tokensReserved,
        tokensCharged: j.tokensCharged,
        provider: j.provider,
        providerCostUsd: j.providerCostUsd,
        attempts: j.attempts,
        error: j.error,
        createdAt: j.createdAt,
        startedAt: j.startedAt,
        finishedAt: j.finishedAt,
      })
      .from(j)
      .where(
        and(
          query.status ? eq(j.status, query.status) : undefined,
          query.type ? eq(j.type, query.type) : undefined,
          query.userId ? eq(j.userId, query.userId) : undefined,
          query.teamId ? eq(j.teamId, query.teamId) : undefined,
          query.before ? lt(j.createdAt, query.before) : undefined,
        ),
      )
      .orderBy(desc(j.createdAt))
      .limit(query.limit);
    return {
      items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), startedAt: r.startedAt?.toISOString() ?? null, finishedAt: r.finishedAt?.toISOString() ?? null })),
    };
  });

  // --- Audit log -----------------------------------------------------------------------------------

  app.get('/audit-log', async (req) => {
    const { query } = validate(req, {
      query: z.object({ action: z.string().max(100).optional(), actorId: z.string().max(64).optional(), targetType: z.string().max(40).optional(), targetId: z.string().max(100).optional(), ...pageQuery }),
    });
    const a = schema.auditLog;
    const rows = await app.db
      .select()
      .from(a)
      .where(
        and(
          query.action ? (query.action.endsWith('*') ? ilike(a.action, `${query.action.slice(0, -1)}%`) : eq(a.action, query.action)) : undefined,
          query.actorId ? eq(a.actorId, query.actorId) : undefined,
          query.targetType ? eq(a.targetType, query.targetType) : undefined,
          query.targetId ? eq(a.targetId, query.targetId) : undefined,
          query.before ? lt(a.createdAt, query.before) : undefined,
        ),
      )
      .orderBy(desc(a.createdAt), desc(a.id))
      .limit(query.limit);
    return { items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
  });

  // --- Waitlist ------------------------------------------------------------------------------------

  const waitlistQuery = z.object({ source: z.string().max(100).optional(), role: z.string().max(40).optional(), presale: z.enum(['true', 'false']).optional(), since: z.coerce.date().optional(), ...pageQuery, limit: z.coerce.number().int().min(1).max(10_000).default(100) });

  async function waitlistRows(query: z.infer<typeof waitlistQuery>) {
    const w = schema.waitlistEntries;
    return app.db
      .select()
      .from(w)
      .where(
        and(
          query.source ? or(eq(w.source, query.source), sql`${w.utm}->>'utm_source' = ${query.source}`) : undefined,
          query.role ? eq(w.role, query.role) : undefined,
          query.presale ? eq(w.presale, query.presale === 'true') : undefined,
          query.since ? gte(w.createdAt, query.since) : undefined,
          query.before ? lt(w.createdAt, query.before) : undefined,
        ),
      )
      .orderBy(desc(w.createdAt))
      .limit(query.limit);
  }

  app.get('/waitlist', async (req) => {
    const { query } = validate(req, { query: waitlistQuery });
    const [total] = await app.db
      .select({ n: sql<number>`count(*)::int`, presale: sql<number>`count(*) FILTER (WHERE ${schema.waitlistEntries.presale})::int` })
      .from(schema.waitlistEntries);
    return { total: total?.n ?? 0, presale: total?.presale ?? 0, items: (await waitlistRows(query)).map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })) };
  });

  app.get('/waitlist.csv', async (req, reply) => {
    const { query } = validate(req, { query: waitlistQuery });
    const rows = await waitlistRows(query);
    const header = ['id', 'createdAt', 'phone', 'email', 'name', 'role', 'source', 'utm_source', 'utm_medium', 'utm_campaign', 'referralCode', 'note', 'presale'];
    const lines = [header.join(',')].concat(
      rows.map((r) =>
        [r.id, r.createdAt.toISOString(), r.phone, r.email, r.name, r.role, r.source, r.utm?.utm_source, r.utm?.utm_medium, r.utm?.utm_campaign, r.referralCode, r.note, r.presale ? 'yes' : 'no'].map(csvCell).join(','),
      ),
    );
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.waitlist_exported', targetType: 'waitlist', meta: { rows: rows.length } }));
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="waitlist.csv"')
      .send(`﻿${lines.join('\n')}\n`);
  });

  // --- Speech-to-text training data (consented caption corrections) -------------------------------

  const sttQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100), cursor: z.string().max(200).optional(), language: languageSchema.optional() });

  app.get('/stt-corrections/summary', async () => correctionSummary(app.db));

  app.get('/stt-corrections', async (req) => {
    const { query } = validate(req, { query: sttQuery });
    return listCorrectionSamples(app.db, { limit: query.limit, cursor: query.cursor ?? null, language: query.language ?? null });
  });

  /** JSON Lines, one segment per line (audio key + media-time window + original/corrected text). */
  app.get('/stt-corrections.jsonl', async (req, reply) => {
    const { query } = validate(req, { query: sttQuery.extend({ limit: z.coerce.number().int().min(1).max(5000).default(1000) }) });
    const page = await listCorrectionSamples(app.db, { limit: query.limit, cursor: query.cursor ?? null, language: query.language ?? null });
    const lines = page.items.flatMap((t) =>
      t.corrections.map((c) =>
        JSON.stringify({ transcriptId: t.transcriptId, storageKey: t.storageKey, language: t.language, provider: t.provider, start: c.start, end: c.end, original: c.original, corrected: c.corrected }),
      ),
    );
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.stt_corrections_exported', targetType: 'transcripts', meta: { transcripts: page.items.length, segments: lines.length } }));
    if (page.nextCursor) reply.header('x-next-cursor', page.nextCursor);
    return reply
      .header('content-type', 'application/x-ndjson; charset=utf-8')
      .header('content-disposition', 'attachment; filename="stt-corrections.jsonl"')
      .send(lines.length ? `${lines.join('\n')}\n` : '');
  });

  // --- Affiliates ----------------------------------------------------------------------------------

  app.get('/affiliates', async (req) => {
    const { query } = validate(req, { query: z.object({ status: z.enum(['active', 'paused', 'terminated']).optional() }) });
    const rows = await app.db
      .select()
      .from(schema.affiliates)
      .where(query.status ? eq(schema.affiliates.status, query.status) : undefined)
      .orderBy(desc(schema.affiliates.createdAt));
    return { items: await Promise.all(rows.map(async (a) => ({ ...affiliateToDto(a), summary: await affiliateSummary(app.db, a.id) }))) };
  });

  app.post('/affiliates', async (req, reply) => {
    const { body } = validate(req, { body: affiliateCreateSchema });
    let userId = body.userId ?? null;
    if (!userId && body.phone) {
      const [u] = await app.db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.phone, body.phone));
      userId = u?.id ?? null;
    }
    if (!userId) throw new AppError('NOT_FOUND', { messageFa: 'کاربر همکار پیدا نشد؛ ابتدا باید در سایت ثبت‌نام کند.' });
    const code = normalizeReferralCode(body.code);
    if (!AFFILIATE_CODE_RE.test(code)) throw new AppError('VALIDATION_ERROR', { messageFa: 'کد همکاری فقط می‌تواند شامل حروف انگلیسی، عدد، - و _ باشد.' });
    if (await resolveReferralCode(app.db, code)) throw new AppError('ALREADY_EXISTS', { messageFa: 'این کد قبلاً استفاده شده است.' });
    let iban: string | null = null;
    if (body.iban) {
      iban = normalizeIban(body.iban);
      if (!isValidIranIban(iban)) throw new AppError('VALIDATION_ERROR', { messageFa: 'شمارهٔ شبا معتبر نیست.' });
    }
    const [row] = await app.db
      .insert(schema.affiliates)
      .values({
        userId,
        displayName: body.displayName,
        code,
        commissionPercent: body.commissionPercent,
        commissionDays: body.commissionDays,
        instagramHandle: body.instagramHandle?.replace(/^@/, '') ?? null,
        iban,
        status: body.status,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) throw new AppError('ALREADY_EXISTS', { messageFa: 'این کاربر یا کد قبلاً در برنامهٔ همکاری ثبت شده است.' });
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.affiliate_created', targetType: 'affiliate', targetId: row.id, meta: { code, userId } }));
    return reply.status(201).send({ affiliate: affiliateToDto(row) });
  });

  app.patch('/affiliates/:id', async (req) => {
    const { params, body } = validate(req, { params: idParams, body: affiliatePatchSchema });
    const patch: Partial<typeof schema.affiliates.$inferInsert> = { ...body };
    if (body.iban) {
      const iban = normalizeIban(body.iban);
      if (!isValidIranIban(iban)) throw new AppError('VALIDATION_ERROR', { messageFa: 'شمارهٔ شبا معتبر نیست.' });
      patch.iban = iban;
    }
    if (body.instagramHandle) patch.instagramHandle = body.instagramHandle.replace(/^@/, '');
    const [row] = await app.db.update(schema.affiliates).set(patch).where(eq(schema.affiliates.id, params.id)).returning();
    if (!row) throw new AppError('NOT_FOUND', { messageFa: 'همکار پیدا نشد.' });
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.affiliate_updated', targetType: 'affiliate', targetId: row.id, meta: { patch: { ...body, iban: body.iban ? '***' : body.iban } } }));
    return { affiliate: affiliateToDto(row) };
  });

  app.get('/affiliates/:id/commissions', async (req) => {
    const { params } = validate(req, { params: idParams });
    return { items: await listCommissions(app.db, params.id, { limit: 500 }) };
  });

  app.get('/affiliates/payout-report', async (req) => {
    const { query } = validate(req, { query: z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() }) });
    const to = query.to ?? app.now();
    const from = query.from ?? new Date(to.getTime() - 30 * 86_400_000);
    const rows = await affiliatePayoutReport(app.db, { from, to });
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      totals: { payableRial: rows.reduce((s, r) => s + r.payableRial, 0), pendingRial: rows.reduce((s, r) => s + r.pendingRial, 0) },
      items: rows,
    };
  });

  app.post('/affiliates/commissions/approve-due', async (req) => {
    const approved = await approveDueCommissions(app.db, { now: app.now() });
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.affiliate_commissions_approved', targetType: 'affiliate', meta: { approved } }));
    return { approved };
  });

  app.post('/affiliates/:id/mark-paid', async (req) => {
    const { params, body } = validate(req, { params: idParams, body: z.object({ reference: z.string().trim().min(3).max(100) }) });
    const [aff] = await app.db.select().from(schema.affiliates).where(eq(schema.affiliates.id, params.id));
    if (!aff) throw new AppError('NOT_FOUND', { messageFa: 'همکار پیدا نشد.' });
    if (!aff.iban) throw new AppError('CONFLICT', { messageFa: 'برای این همکار شمارهٔ شبا ثبت نشده است.' });
    const r = await markCommissionsPaid(app.db, { affiliateId: aff.id, now: app.now() });
    if (r.count === 0) throw new AppError('CONFLICT', { messageFa: 'کمیسیون تأییدشده‌ای برای پرداخت وجود ندارد.' });
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.affiliate_paid', targetType: 'affiliate', targetId: aff.id, meta: { ...r, reference: body.reference } }));
    return r;
  });

  // --- Maintenance --------------------------------------------------------------------------------

  app.post('/maintenance/account-deletions', async (req) => {
    const ids = await processAccountDeletions(app.db, app.now());
    await writeAudit(app.db, auditFromRequest(req, { action: 'admin.account_deletions_processed', meta: { count: ids.length } }));
    return { processed: ids.length, userIds: ids };
  });
};

export default adminRoutes;
