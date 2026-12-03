import type { FastifyPluginAsync } from 'fastify';
import authRoutes from './auth/index';
import usersRoutes from './users/index';
import teamsRoutes from './teams/index';
import assetsRoutes from './assets/index';
import projectsRoutes from './projects/index';
import templatesRoutes from './templates/index';
import jobsRoutes from './jobs/index';
import aiRoutes from './ai/index';
import walletRoutes from './wallet/index';
import billingRoutes from './billing/index';
import paymentsRoutes from './payments/index';
import invoicesRoutes from './invoices/index';
import plansRoutes from './plans/index';
import brandkitsRoutes from './brandkits/index';
import apikeysRoutes from './apikeys/index';
import publicRoutes from './public/index';
import marketplaceRoutes from './marketplace/index';
import referralsRoutes from './referrals/index';
import musicRoutes from './music/index';
import reportsRoutes from './reports/index';
import waitlistRoutes from './waitlist/index';
import adminRoutes from './admin/index';
import analyticsRoutes from './analytics/index';
import filesRoutes from './files/index';

/** Route areas (ARCHITECTURE.md). Each is mounted at `/v1/<area>`. */
export const ROUTE_AREAS = ["auth","users","teams","assets","projects","templates","jobs","ai","wallet","billing","payments","invoices","plans","brandkits","apikeys","public","marketplace","referrals","music","reports","waitlist","admin","analytics","files"] as const;
export type RouteArea = (typeof ROUTE_AREAS)[number];

export const routeAreas: Record<RouteArea, FastifyPluginAsync> = {
  auth: authRoutes,
  users: usersRoutes,
  teams: teamsRoutes,
  assets: assetsRoutes,
  projects: projectsRoutes,
  templates: templatesRoutes,
  jobs: jobsRoutes,
  ai: aiRoutes,
  wallet: walletRoutes,
  billing: billingRoutes,
  payments: paymentsRoutes,
  invoices: invoicesRoutes,
  plans: plansRoutes,
  brandkits: brandkitsRoutes,
  apikeys: apikeysRoutes,
  public: publicRoutes,
  marketplace: marketplaceRoutes,
  referrals: referralsRoutes,
  music: musicRoutes,
  reports: reportsRoutes,
  waitlist: waitlistRoutes,
  admin: adminRoutes,
  analytics: analyticsRoutes,
  files: filesRoutes,
};
