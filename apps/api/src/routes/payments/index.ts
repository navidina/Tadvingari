import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `payments` — payment gateway callback/verify and payment history.
 * Mounted at `/v1/payments` by src/app.ts; define routes relative to that prefix.
 */
const paymentsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'payments' }));
};

export default paymentsRoutes;
