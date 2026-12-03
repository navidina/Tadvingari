import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `auth` — OTP login (request/verify), refresh token rotation, logout.
 * Mounted at `/v1/auth` by src/app.ts; define routes relative to that prefix.
 */
const authRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'auth' }));
};

export default authRoutes;
