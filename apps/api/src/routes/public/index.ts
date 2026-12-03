import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { aspectSchema, TEMPLATE_CATEGORIES } from '@tadvingari/shared';
import { listTemplates } from '@tadvingari/templates';
import { sha256 } from '../../lib/crypto';
import { parse, validate } from '../../lib/validate';
import {
  createPublicRender,
  getPublicRenderJob,
  listPublicRenders,
  PUBLIC_TEMPLATE_KINDS,
  publicRenderBodySchema,
  publicRenderDto,
  publicTemplateDto,
} from '../../services/public-renders';

/** Rate-limit bucket per API key (hash of the presented key), falling back to the client IP. */
export function apiKeyRateLimitKey(req: FastifyRequest): string {
  const raw = req.headers['x-api-key'];
  const key = Array.isArray(raw) ? raw[0] : raw;
  return key ? `apikey:${sha256(key).slice(0, 32)}` : `ip:${req.ip}`;
}

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.coerce.date().optional(),
});
const templatesQuerySchema = z.object({
  aspect: aspectSchema.optional(),
  category: z.enum(TEMPLATE_CATEGORIES).optional(),
});
const idempotencyHeader = z.string().trim().min(8).max(100).optional();

/**
 * Route area `public` — business render API authenticated with `X-Api-Key` (docs/api/public-api.md):
 *   GET  /v1/public/templates          (templates:read)
 *   POST /v1/public/renders            (render)     → 202, project + render job, optional signed webhook
 *   GET  /v1/public/renders            (jobs:read)
 *   GET  /v1/public/renders/:id        (jobs:read)  → status, progress, download URL
 * Rate limits are per key.
 */
const publicRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'public' }));

  app.get(
    '/templates',
    { preHandler: app.requireApiKey('templates:read'), config: { rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: apiKeyRateLimitKey } } },
    async (req) => {
      const { query } = validate(req, { query: templatesQuerySchema });
      const items = PUBLIC_TEMPLATE_KINDS.flatMap((kind) => listTemplates({ kind, ...(query.aspect ? { aspect: query.aspect } : {}), ...(query.category ? { category: query.category } : {}) }));
      return { items: items.map(publicTemplateDto) };
    },
  );

  app.post(
    '/renders',
    { preHandler: app.requireApiKey('render'), config: { rateLimit: { max: 30, timeWindow: '1 minute', keyGenerator: apiKeyRateLimitKey } } },
    async (req, reply) => {
      const { body } = validate(req, { body: publicRenderBodySchema });
      const rawIdem = req.headers['idempotency-key'];
      const idempotencyKey = parse(idempotencyHeader, Array.isArray(rawIdem) ? rawIdem[0] : rawIdem);
      const { job, replayed } = await createPublicRender(app, { apiKey: req.apiKey!, body, idempotencyKey, ip: req.ip });
      const dto = await publicRenderDto(app, job);
      reply.header('location', `/v1/public/renders/${job.id}`);
      if (replayed) reply.header('idempotent-replayed', 'true');
      return reply.status(replayed ? 200 : 202).send({ ...dto, statusUrl: `${app.env.PUBLIC_BASE_URL.replace(/\/+$/, '')}/v1/public/renders/${job.id}` });
    },
  );

  app.get(
    '/renders',
    { preHandler: app.requireApiKey('jobs:read'), config: { rateLimit: { max: 300, timeWindow: '1 minute', keyGenerator: apiKeyRateLimitKey } } },
    async (req) => {
      const { query } = validate(req, { query: listQuerySchema });
      const rows = await listPublicRenders(app, req.apiKey!, { limit: query.limit + 1, before: query.before });
      const page = rows.slice(0, query.limit);
      return {
        items: await Promise.all(page.map((j) => publicRenderDto(app, j))),
        nextBefore: rows.length > query.limit ? page[page.length - 1]!.createdAt.toISOString() : null,
      };
    },
  );

  app.get(
    '/renders/:id',
    { preHandler: app.requireApiKey('jobs:read'), config: { rateLimit: { max: 600, timeWindow: '1 minute', keyGenerator: apiKeyRateLimitKey } } },
    async (req) => {
      const { params } = validate(req, { params: z.object({ id: z.string().min(1).max(64) }) });
      return publicRenderDto(app, await getPublicRenderJob(app, req.apiKey!, params.id));
    },
  );
};

export default publicRoutes;
