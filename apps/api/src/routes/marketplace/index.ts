import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `marketplace` — template marketplace: submit, review, buy, author earnings and payouts.
 * Mounted at `/v1/marketplace` by src/app.ts; define routes relative to that prefix.
 */
const marketplaceRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'marketplace' }));
};

export default marketplaceRoutes;
