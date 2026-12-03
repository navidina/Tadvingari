import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `waitlist` — phase-0 landing page waitlist sign-ups.
 * Mounted at `/v1/waitlist` by src/app.ts; define routes relative to that prefix.
 */
const waitlistRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'waitlist' }));
};

export default waitlistRoutes;
