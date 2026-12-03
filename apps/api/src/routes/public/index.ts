import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `public` — business render API (X-Api-Key): templates, render, job status.
 * Mounted at `/v1/public` by src/app.ts; define routes relative to that prefix.
 */
const publicRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'public' }));
};

export default publicRoutes;
