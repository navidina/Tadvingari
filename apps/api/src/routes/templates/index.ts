import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `templates` — template catalog (built-in + approved marketplace), filters and search.
 * Mounted at `/v1/templates` by src/app.ts; define routes relative to that prefix.
 */
const templatesRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'templates' }));
};

export default templatesRoutes;
