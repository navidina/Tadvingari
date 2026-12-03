import type { FastifyPluginAsync } from 'fastify';
import { asc, eq, schema } from '@tadvingari/db';
import { PLANS, type PlanDto } from '@tadvingari/shared';
import { handleSubscribe } from '../billing/index';

/**
 * Route area `plans` — public plan catalogue (prices are config, from the `plans` table) and
 * subscribe → payment redirect. Mounted at `/v1/plans`.
 */
const plansRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'plans' }));

  app.get('/', async (): Promise<{ items: PlanDto[] }> => {
    const rows = await app.db.select().from(schema.plans).where(eq(schema.plans.active, true)).orderBy(asc(schema.plans.sortOrder));
    return {
      items: rows.map((p) => ({
        id: p.id,
        nameFa: p.nameFa,
        descriptionFa: p.descriptionFa,
        featuresFa: p.featuresFa,
        priceRial: { monthly: p.priceMonthlyRial, yearly: p.priceYearlyRial },
        entitlements: { ...PLANS[p.id].entitlements, ...p.entitlements } as Record<string, unknown>,
      })),
    };
  });

  app.post('/subscribe', { preHandler: app.requireUser, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => handleSubscribe(app, req));
};

export default plansRoutes;
