import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `projects` — projects CRUD, versions (autosave + named snapshots), duplicate, render request.
 * Mounted at `/v1/projects` by src/app.ts; define routes relative to that prefix.
 */
const projectsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'projects' }));
};

export default projectsRoutes;
