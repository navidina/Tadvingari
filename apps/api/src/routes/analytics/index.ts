import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { AppError } from '@tadvingari/shared';
import { CLIENT_EVENTS, isClientEvent, trackMany, type TrackInput } from '../../lib/analytics';
import { validate } from '../../lib/validate';
import { computeKpis } from '../../services/kpi';

export const MAX_EVENTS_PER_BATCH = 50;

const propValue = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);
const batchSchema = z.object({
  /** Stable random id from the browser (before login). */
  anonymousId: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
  events: z
    .array(
      z.object({
        event: z.string().min(1).max(64),
        props: z.record(z.string().max(64), propValue).optional(),
        /** Client clock (kept in props as `clientTs`; the server clock is authoritative). */
        ts: z.string().max(40).optional(),
      }),
    )
    .min(1)
    .max(MAX_EVENTS_PER_BATCH),
});

const kpiQuerySchema = z.object({ asOf: z.coerce.date().optional() });

/**
 * Route area `analytics` — batched client event ingestion and the KPI report (admin).
 * Mounted at `/v1/analytics`.
 */
const analyticsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'analytics' }));

  app.get('/events/allowed', async () => ({ events: CLIENT_EVENTS }));

  /** Client events in batches (≤ 50). Unknown or server-only events are dropped, not rejected. */
  app.post(
    '/events',
    { preHandler: app.optionalUser, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const { body } = validate(req, { body: batchSchema });
      if (!req.user && !body.anonymousId) {
        throw new AppError('VALIDATION_ERROR', { messageFa: 'شناسهٔ ناشناس لازم است.', details: { issues: [{ path: 'anonymousId', message: 'required when not signed in' }] } });
      }
      const now = app.now();
      const accepted: TrackInput[] = [];
      const dropped: string[] = [];
      for (const e of body.events) {
        if (!isClientEvent(e.event)) {
          dropped.push(e.event);
          continue;
        }
        accepted.push({
          userId: req.user?.id ?? null,
          anonymousId: body.anonymousId ?? null,
          event: e.event,
          props: { ...(e.props ?? {}), ...(e.ts ? { clientTs: e.ts } : {}) },
          ts: now,
        });
      }
      await trackMany(app.db, accepted);
      return reply.status(202).send({ accepted: accepted.length, dropped: dropped.length, droppedEvents: [...new Set(dropped)] });
    },
  );

  /** Roadmap KPIs (docs/product/kpis.md). `?asOf=` evaluates them at a past instant. */
  app.get('/kpis', { preHandler: app.requireAdmin }, async (req) => {
    const { query } = validate(req, { query: kpiQuerySchema });
    return computeKpis(app.db, query.asOf ?? app.now());
  });
};

export default analyticsRoutes;
