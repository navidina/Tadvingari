import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `wallet` — wallet balance, ledger, token packages and package purchase.
 * Mounted at `/v1/wallet` by src/app.ts; define routes relative to that prefix.
 */
const walletRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'wallet' }));
};

export default walletRoutes;
