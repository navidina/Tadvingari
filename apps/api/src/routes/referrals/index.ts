import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { isValidIranIban, normalizeIban, onPaymentSucceeded } from '@tadvingari/billing';
import { eq, schema } from '@tadvingari/db';
import { AppError, toPersianDigits } from '@tadvingari/shared';
import { validate } from '../../lib/validate';
import { requireActiveUser } from '../../services/accounts';
import { auditFromRequest, writeAudit } from '../../services/audit';
import {
  AFFILIATE_CODE_RE,
  affiliateSummary,
  affiliateToDto,
  ensureReferralCode,
  getReferralConfig,
  handleReferralPayment,
  listCommissions,
  listReferees,
  normalizeReferralCode,
  referralStats,
  resolveReferralCode,
} from '../../services/referrals';

const applySchema = z.object({
  displayName: z.string().trim().min(2).max(80),
  instagramHandle: z
    .string()
    .trim()
    .max(40)
    .transform((v) => v.replace(/^@/, ''))
    .pipe(z.string().regex(/^[A-Za-z0-9._]{1,30}$/))
    .optional(),
  desiredCode: z.string().trim().max(32).optional(),
  iban: z.string().trim().max(40).optional(),
});

/**
 * Route area `referrals` — referral code + stats, referee list, public code lookup, and the
 * affiliate (influencer) dashboard. Mounted at `/v1/referrals`. Also registers the billing
 * payment-success hook that rewards referrers and records affiliate commissions.
 */
const referralsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'referrals' }));

  // Billing hook: runs once per successful payment, with the db the payment was finalized on.
  const off = onPaymentSucceeded(async (event, db) => {
    const r = await handleReferralPayment(db, event, event.paidAt);
    if (r.referrerRewarded || r.commission) app.log.info({ paymentId: event.paymentId, ...r }, 'referral reward applied');
  });
  app.addHook('onClose', async () => {
    off();
  });

  function linkFor(code: string): string {
    return `${app.env.WEB_BASE_URL.replace(/\/+$/, '')}/?ref=${encodeURIComponent(code)}`;
  }

  app.get('/me', { preHandler: app.requireUser }, async (req) => {
    await requireActiveUser(app.db, req.user!.id);
    const code = await ensureReferralCode(app.db, req.user!.id);
    const cfg = await getReferralConfig(app.db);
    return {
      code,
      link: linkFor(code),
      rewards: { referrerTokens: cfg.referrerTokens, refereeTokens: cfg.refereeTokens, bonusExpiryDays: cfg.bonusExpiryDays },
      stats: await referralStats(app.db, req.user!.id),
      messageFa: `دوستانتان را دعوت کنید: آن‌ها ${toPersianDigits(cfg.refereeTokens)} توکن هدیه می‌گیرند و با اولین خریدشان ${toPersianDigits(cfg.referrerTokens)} توکن به شما می‌رسد.`,
    };
  });

  app.get('/me/referees', { preHandler: app.requireUser }, async (req) => {
    const { query } = validate(req, { query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), before: z.coerce.date().optional() }) });
    return { items: await listReferees(app.db, req.user!.id, query) };
  });

  /** Public: check a code from a landing link (`?ref=`) before signup. */
  app.get('/codes/:code', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const { params } = validate(req, { params: z.object({ code: z.string().min(1).max(40) }) });
    const r = await resolveReferralCode(app.db, params.code);
    if (!r) return { valid: false as const, code: normalizeReferralCode(params.code) };
    const cfg = await getReferralConfig(app.db);
    let referrerName: string | null = null;
    if (r.affiliateId) {
      const [a] = await app.db.select({ name: schema.affiliates.displayName }).from(schema.affiliates).where(eq(schema.affiliates.id, r.affiliateId));
      referrerName = a?.name ?? null;
    } else {
      const [u] = await app.db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, r.referrerId));
      referrerName = u?.name ? u.name.split(/\s+/)[0]! : null;
    }
    return { valid: true as const, code: r.code, kind: r.affiliateId ? 'affiliate' : 'user', referrerName, refereeTokens: cfg.refereeTokens };
  });

  // --- Affiliates (influencers) -----------------------------------------------------------------

  app.get('/affiliate', { preHandler: app.requireUser }, async (req) => {
    const [aff] = await app.db.select().from(schema.affiliates).where(eq(schema.affiliates.userId, req.user!.id));
    if (!aff) throw new AppError('NOT_FOUND', { messageFa: 'شما هنوز در برنامهٔ همکاری در فروش عضو نیستید.' });
    return {
      affiliate: affiliateToDto(aff),
      link: linkFor(aff.code),
      summary: await affiliateSummary(app.db, aff.id),
      commissions: await listCommissions(app.db, aff.id, { limit: 50 }),
    };
  });

  /** Apply to the affiliate program; an admin activates the account (status paused → active). */
  app.post('/affiliate/apply', { preHandler: app.requireUser, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (req, reply) => {
    const { body } = validate(req, { body: applySchema });
    await requireActiveUser(app.db, req.user!.id);
    const [existing] = await app.db.select({ id: schema.affiliates.id }).from(schema.affiliates).where(eq(schema.affiliates.userId, req.user!.id));
    if (existing) throw new AppError('ALREADY_EXISTS', { messageFa: 'درخواست همکاری شما قبلاً ثبت شده است.' });
    let iban: string | null = null;
    if (body.iban) {
      iban = normalizeIban(body.iban);
      if (!isValidIranIban(iban)) throw new AppError('VALIDATION_ERROR', { messageFa: 'شمارهٔ شبا معتبر نیست.', details: { issues: [{ path: 'iban', message: 'invalid IBAN', code: 'invalid_format' }] } });
    }
    let code = body.desiredCode ? normalizeReferralCode(body.desiredCode) : body.instagramHandle ? normalizeReferralCode(body.instagramHandle) : '';
    if (!AFFILIATE_CODE_RE.test(code)) code = await ensureReferralCode(app.db, req.user!.id).then((c) => `A${c}`);
    const clash = (await resolveReferralCode(app.db, code)) !== null;
    const [taken] = await app.db.select({ id: schema.affiliates.id }).from(schema.affiliates).where(eq(schema.affiliates.code, code));
    if (clash || taken) throw new AppError('ALREADY_EXISTS', { messageFa: 'این کد قبلاً استفاده شده است؛ کد دیگری انتخاب کنید.', details: { code } });
    const [aff] = await app.db
      .insert(schema.affiliates)
      .values({ userId: req.user!.id, displayName: body.displayName, code, instagramHandle: body.instagramHandle ?? null, iban, status: 'paused', createdAt: app.now() })
      .returning();
    await writeAudit(app.db, auditFromRequest(req, { action: 'affiliate.applied', targetType: 'affiliate', targetId: aff!.id, meta: { code } }));
    return reply.status(201).send({ affiliate: affiliateToDto(aff!), messageFa: 'درخواست شما ثبت شد و پس از بررسی فعال می‌شود.' });
  });

  app.put('/affiliate/iban', { preHandler: app.requireUser }, async (req) => {
    const { body } = validate(req, { body: z.object({ iban: z.string().trim().min(10).max(40) }) });
    const iban = normalizeIban(body.iban);
    if (!isValidIranIban(iban)) throw new AppError('VALIDATION_ERROR', { messageFa: 'شمارهٔ شبا معتبر نیست.', details: { issues: [{ path: 'iban', message: 'invalid IBAN', code: 'invalid_format' }] } });
    const [aff] = await app.db.update(schema.affiliates).set({ iban }).where(eq(schema.affiliates.userId, req.user!.id)).returning();
    if (!aff) throw new AppError('NOT_FOUND', { messageFa: 'شما در برنامهٔ همکاری در فروش عضو نیستید.' });
    await writeAudit(app.db, auditFromRequest(req, { action: 'affiliate.iban_updated', targetType: 'affiliate', targetId: aff.id }));
    return { affiliate: affiliateToDto(aff) };
  });
};

export default referralsRoutes;
