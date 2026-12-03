import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `music` — royalty-free music & SFX library.
 * Mounted at `/v1/music` by src/app.ts; define routes relative to that prefix.
 */
const musicRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'music' }));
};

export default musicRoutes;
