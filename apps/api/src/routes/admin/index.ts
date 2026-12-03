import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `admin` — admin console: users, pricing config, reviews, payouts, KPIs.
 * Mounted at `/v1/admin` by src/app.ts; define routes relative to that prefix.
 */
const adminRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'admin' }));
};

export default adminRoutes;
