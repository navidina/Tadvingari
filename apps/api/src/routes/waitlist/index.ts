import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { eq, lte, or, schema, sql } from '@tadvingari/db';
import { iranMobileSchema, toPersianDigits } from '@tadvingari/shared';
import { trackSafe } from '../../lib/analytics';
import { validate } from '../../lib/validate';
import { normalizeReferralCode } from '../../services/referrals';

export const WAITLIST_ROLES = ['creator', 'business', 'educator', 'agency', 'other'] as const;

const utmSchema = z
  .object({
    utm_source: z.string().trim().max(100).optional(),
    utm_medium: z.string().trim().max(100).optional(),
    utm_campaign: z.string().trim().max(100).optional(),
    utm_term: z.string().trim().max(100).optional(),
    utm_content: z.string().trim().max(100).optional(),
  })
  .strict();

const joinSchema = z
  .object({
    phone: iranMobileSchema.optional(),
    email: z.email().max(200).optional(),
    name: z.string().trim().min(1).max(80).optional(),
    role: z.enum(WAITLIST_ROLES).optional(),
    source: z.string().trim().max(100).optional(),
    utm: utmSchema.optional(),
    referralCode: z.string().trim().max(32).optional(),
    note: z.string().trim().max(1000).optional(),
    /** «آماده‌ام پیش‌خرید کنم» — phase-0 gate metric (10 ready to pre-buy). */
    presale: z.boolean().optional(),
  })
  .refine((v) => Boolean(v.phone || v.email), { message: 'شمارهٔ موبایل یا ایمیل لازم است', path: ['phone'] });

/**
 * Route area `waitlist` — Phase-0 landing page sign-ups (phone/email, role, source + UTM) and the
 * public counter. Admin listing/export lives in `/v1/admin/waitlist`. Mounted at `/v1/waitlist`.
 */
const waitlistRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'waitlist' }));

  async function positionOf(createdAt: Date): Promise<number> {
    const [row] = await app.db.select({ n: sql<number>`count(*)::int` }).from(schema.waitlistEntries).where(lte(schema.waitlistEntries.createdAt, createdAt));
    return row?.n ?? 0;
  }

  app.post('/', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req, reply) => {
    const { body } = validate(req, { body: joinSchema });
    const email = body.email?.toLowerCase();
    const conds = [body.phone ? eq(schema.waitlistEntries.phone, body.phone) : undefined, email ? eq(schema.waitlistEntries.email, email) : undefined].filter(
      (c): c is NonNullable<typeof c> => c !== undefined,
    );
    const [existing] = await app.db.select().from(schema.waitlistEntries).where(or(...conds)).limit(1);
    if (existing) {
      // A returning visitor can still raise their hand for the pre-sale.
      if (body.presale && !existing.presale) {
        await app.db.update(schema.waitlistEntries).set({ presale: true }).where(eq(schema.waitlistEntries.id, existing.id));
        await trackSafe(app.db, null, 'waitlist_joined', { role: existing.role, source: existing.source, presale: true, returning: true }, { onError: (err) => req.log.warn({ err }, 'track failed') });
      }
      const position = await positionOf(existing.createdAt);
      return reply.status(200).send({ joined: true, alreadyJoined: true, position, positionFa: toPersianDigits(position), messageFa: 'شما قبلاً در لیست انتظار ثبت شده‌اید.' });
    }
    const [row] = await app.db
      .insert(schema.waitlistEntries)
      .values({
        phone: body.phone ?? null,
        email: email ?? null,
        name: body.name ?? null,
        role: body.role ?? null,
        source: body.source ?? body.utm?.utm_source ?? null,
        utm: body.utm && Object.keys(body.utm).length ? (body.utm as Record<string, string>) : null,
        referralCode: body.referralCode ? normalizeReferralCode(body.referralCode) || null : null,
        note: body.note ?? null,
        presale: body.presale ?? false,
        createdAt: app.now(),
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      // Lost a race with an identical sign-up.
      return reply.status(200).send({ joined: true, alreadyJoined: true, position: null, positionFa: null, messageFa: 'شما قبلاً در لیست انتظار ثبت شده‌اید.' });
    }
    await trackSafe(app.db, null, 'waitlist_joined', { role: body.role ?? null, source: row.source, presale: row.presale }, { onError: (err) => req.log.warn({ err }, 'track failed') });
    const position = await positionOf(row.createdAt);
    return reply.status(201).send({
      joined: true,
      alreadyJoined: false,
      position,
      positionFa: toPersianDigits(position),
      messageFa: 'ثبت‌نام شما در لیست انتظار انجام شد؛ به‌محض آغاز نسخهٔ آزمایشی خبرتان می‌کنیم.',
    });
  });

  app.get('/count', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async () => {
    const [row] = await app.db.select({ n: sql<number>`count(*)::int` }).from(schema.waitlistEntries);
    const count = row?.n ?? 0;
    return { count, countFa: toPersianDigits(count) };
  });
};

export default waitlistRoutes;
