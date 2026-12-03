import type { FastifyPluginAsync } from 'fastify';

/**
 * Route area `referrals` — referral codes, referral stats and affiliate (influencer) program.
 * Mounted at `/v1/referrals` by src/app.ts; define routes relative to that prefix.
 */
const referralsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'referrals' }));
};

export default referralsRoutes;
