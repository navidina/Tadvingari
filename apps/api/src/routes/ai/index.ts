import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `ai` — token estimate + AI operations (POST /v1/ai/<op>) → reserve tokens and enqueue.
 * Mounted at `/v1/ai` by src/app.ts; define routes relative to that prefix.
 */
const aiRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'ai' }));
};

export default aiRoutes;
