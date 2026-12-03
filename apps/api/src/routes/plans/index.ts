import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `plans` — public plan catalog with prices.
 * Mounted at `/v1/plans` by src/app.ts; define routes relative to that prefix.
 */
const plansRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'plans' }));
};

export default plansRoutes;
