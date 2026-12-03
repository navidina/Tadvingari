import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `reports` — abuse / copyright reports.
 * Mounted at `/v1/reports` by src/app.ts; define routes relative to that prefix.
 */
const reportsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'reports' }));
};

export default reportsRoutes;
