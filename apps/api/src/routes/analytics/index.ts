import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `analytics` — product analytics event ingestion and KPI queries.
 * Mounted at `/v1/analytics` by src/app.ts; define routes relative to that prefix.
 */
const analyticsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'analytics' }));
};

export default analyticsRoutes;
