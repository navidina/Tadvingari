import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `users` — current user profile (GET/PATCH /me), account settings.
 * Mounted at `/v1/users` by src/app.ts; define routes relative to that prefix.
 */
const usersRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'users' }));
};

export default usersRoutes;
