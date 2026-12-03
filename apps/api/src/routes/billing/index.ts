import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `billing` — subscriptions (subscribe, cancel), entitlements and render quota.
 * Mounted at `/v1/billing` by src/app.ts; define routes relative to that prefix.
 */
const billingRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'billing' }));
};

export default billingRoutes;
