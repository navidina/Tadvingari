import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `jobs` — job status, list, cancel, confirm (expensive ops) and SSE progress (GET /:id/events).
 * Mounted at `/v1/jobs` by src/app.ts; define routes relative to that prefix.
 */
const jobsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'jobs' }));
};

export default jobsRoutes;
