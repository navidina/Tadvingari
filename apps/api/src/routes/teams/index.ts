import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `teams` — teams, members, roles and invites (business plan).
 * Mounted at `/v1/teams` by src/app.ts; define routes relative to that prefix.
 */
const teamsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'teams' }));
};

export default teamsRoutes;
