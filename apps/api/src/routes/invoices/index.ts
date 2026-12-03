import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `invoices` — official invoices (list, detail, buyer legal info).
 * Mounted at `/v1/invoices` by src/app.ts; define routes relative to that prefix.
 */
const invoicesRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'invoices' }));
};

export default invoicesRoutes;
