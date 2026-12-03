import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `brandkits` — brand kits: logo, colors, fonts, intro/outro.
 * Mounted at `/v1/brandkits` by src/app.ts; define routes relative to that prefix.
 */
const brandkitsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'brandkits' }));
};

export default brandkitsRoutes;
