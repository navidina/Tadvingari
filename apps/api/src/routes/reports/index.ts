import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { validate } from '../../lib/validate';
import { ABUSE_REASON_LABELS_FA, ABUSE_REASONS, ABUSE_TARGETS, listReports, reportToDto, submitReport } from '../../services/reports';

const contactSchema = z
  .string()
  .trim()
  .max(200)
  .refine((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || /^(\+98|0098|0)?9\d{9}$/.test(v.replace(/[\s-]/g, '').replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))), {
    message: 'ایمیل یا شمارهٔ موبایل معتبر وارد کنید',
  });

const submitSchema = z.object({
  targetType: z.enum(ABUSE_TARGETS),
  targetId: z.string().trim().min(1).max(200),
  reason: z.enum(ABUSE_REASONS),
  description: z.string().trim().max(5000).optional(),
  contact: contactSchema.optional(),
});

/** Anonymous reports are bucketed by IP, signed-in ones by user id. */
function reportRateKey(req: FastifyRequest): string {
  const auth = req.headers.authorization;
  return auth ? `auth:${auth.slice(-24)}` : `ip:${req.ip}`;
}

/**
 * Route area `reports` — abuse / copyright reports (anonymous allowed, rate limited). Admin review
 * lives in the `admin` area (`/v1/admin/reports`). Mounted at `/v1/reports`.
 */
const reportsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'reports' }));

  app.get('/reasons', async () => ({
    reasons: ABUSE_REASONS.map((r) => ({ reason: r, labelFa: ABUSE_REASON_LABELS_FA[r] })),
    targets: ABUSE_TARGETS,
  }));

  app.post(
    '/',
    { preHandler: app.optionalUser, config: { rateLimit: { max: 10, timeWindow: '1 hour', keyGenerator: reportRateKey } } },
    async (req, reply) => {
      const { body } = validate(req, { body: submitSchema });
      const { report, duplicate } = await submitReport(app.db, {
        reporterId: req.user?.id ?? null,
        contact: body.contact ?? null,
        targetType: body.targetType,
        targetId: body.targetId,
        reason: body.reason,
        description: body.description ?? null,
        now: app.now(),
      });
      return reply.status(duplicate ? 200 : 201).send({
        report: reportToDto(report),
        duplicate,
        messageFa: duplicate ? 'گزارش شما قبلاً ثبت شده و در حال بررسی است.' : 'گزارش شما ثبت شد و حداکثر ظرف ۷۲ ساعت بررسی می‌شود. سپاس از همراهی شما.',
      });
    },
  );

  app.get('/mine', { preHandler: app.requireUser }, async (req) => {
    const { query } = validate(req, { query: z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }) });
    const rows = await listReports(app.db, { reporterId: req.user!.id, limit: query.limit });
    return { items: rows.map((r) => reportToDto(r)) };
  });
};

export default reportsRoutes;
