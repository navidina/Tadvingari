import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `apikeys` — business API keys: create (shown once), list, revoke.
 * Mounted at `/v1/apikeys` by src/app.ts; define routes relative to that prefix.
 */
const apikeysRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'apikeys' }));
};

export default apikeysRoutes;
