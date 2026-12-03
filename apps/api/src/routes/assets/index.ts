import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `assets` — upload init (presigned/multipart), complete (probe, limits, thumbnail), list, delete.
 * Mounted at `/v1/assets` by src/app.ts; define routes relative to that prefix.
 */
const assetsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'assets' }));
};

export default assetsRoutes;
