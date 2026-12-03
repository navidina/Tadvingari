import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getEffectivePlan } from '@tadvingari/billing';
import { and, desc, eq, isNull, schema, sql } from '@tadvingari/db';
import { API_KEY_SCOPES, apiKeyScopeSchema, AppError, type ApiKeyScope, type OkResponse } from '@tadvingari/shared';
import { generateApiKey } from '../../lib/crypto';
import { resolveOwnerContext } from '../../lib/context';
import { validate } from '../../lib/validate';
import { webhookSecretFor } from '../../lib/webhooks';
import { auditFromRequest, writeAudit } from '../../services/audit';

export const MAX_ACTIVE_API_KEYS = 20;
export const DEFAULT_API_KEY_SCOPES: ApiKeyScope[] = ['render', 'templates:read', 'jobs:read'];

export const API_KEY_SCOPE_LABELS_FA: Record<ApiKeyScope, string> = {
  render: 'ساخت رندر (render:write)',
  'templates:read': 'خواندن فهرست قالب‌ها',
  'assets:write': 'بارگذاری فایل',
  'jobs:read': 'خواندن وضعیت رندرها',
};

const createBodySchema = z.object({
  name: z.string().trim().min(2).max(60),
  scopes: z.array(apiKeyScopeSchema).min(1).max(API_KEY_SCOPES.length).optional(),
  expiresInDays: z.number().int().min(1).max(3650).optional(),
});
const idParams = z.object({ id: z.uuid() });

type ApiKeyRow = typeof schema.apiKeys.$inferSelect;

function keyToDto(k: ApiKeyRow) {
  return {
    id: k.id,
    name: k.name,
    prefix: k.prefix,
    scopes: k.scopes,
    teamId: k.teamId,
    createdById: k.createdById,
    createdAt: k.createdAt.toISOString(),
    lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
    expiresAt: k.expiresAt?.toISOString() ?? null,
    revokedAt: k.revokedAt?.toISOString() ?? null,
  };
}

/**
 * Route area `apikeys` — business API keys of a team (`X-Team-Id`, team admins): create (the secret
 * is shown once; only its SHA-256 and prefix are stored), list, revoke, webhook signing secret.
 * Mounted at `/v1/apikeys`. Keys authenticate `/v1/public/*` with `X-Api-Key`.
 */
const apikeysRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'apikeys' }));

  app.get('/scopes', async () => ({ items: API_KEY_SCOPES.map((s) => ({ scope: s, labelFa: API_KEY_SCOPE_LABELS_FA[s], default: DEFAULT_API_KEY_SCOPES.includes(s) })) }));

  app.post('/', { preHandler: app.requireUser, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    const { body } = validate(req, { body: createBodySchema });
    const ctx = await resolveOwnerContext(req, { requireTeam: true, permission: 'apikeys.manage' });
    const teamId = ctx.teamId!;
    const now = app.now();
    const eff = await getEffectivePlan(app.db, { userId: ctx.userId, teamId }, now);
    if (!eff.entitlements.apiAccess) {
      throw new AppError('PLAN_REQUIRED', { messageFa: 'API رندر فقط در پلن کسب‌وکار فعال است.', details: { requiredPlan: 'business' } });
    }
    const [active] = await app.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.apiKeys)
      .where(and(eq(schema.apiKeys.teamId, teamId), isNull(schema.apiKeys.revokedAt)));
    if ((active?.n ?? 0) >= MAX_ACTIVE_API_KEYS) {
      throw new AppError('CONFLICT', { messageFa: 'سقف تعداد کلیدهای فعال پر شده است؛ یک کلید قدیمی را باطل کنید.', details: { max: MAX_ACTIVE_API_KEYS } });
    }
    const generated = generateApiKey();
    const scopes = [...new Set(body.scopes ?? DEFAULT_API_KEY_SCOPES)];
    const [row] = await app.db
      .insert(schema.apiKeys)
      .values({
        teamId,
        createdById: ctx.userId,
        name: body.name,
        prefix: generated.prefix,
        keyHash: generated.hash,
        scopes,
        expiresAt: body.expiresInDays ? new Date(now.getTime() + body.expiresInDays * 86_400_000) : null,
        createdAt: now,
      })
      .returning();
    await writeAudit(app.db, auditFromRequest(req, { action: 'apikey.created', targetType: 'api_key', targetId: row!.id, meta: { teamId, prefix: row!.prefix, scopes } }));
    return reply.status(201).send({
      apiKey: keyToDto(row!),
      /** Shown only once. */
      key: generated.key,
      webhookSecret: webhookSecretFor(app.env.JWT_SECRET, row!.id),
      messageFa: 'این کلید فقط همین یک بار نمایش داده می‌شود؛ آن را در جای امنی ذخیره کنید.',
    });
  });

  app.get('/', { preHandler: app.requireUser }, async (req) => {
    const ctx = await resolveOwnerContext(req, { requireTeam: true, permission: 'apikeys.manage' });
    const { query } = validate(req, { query: z.object({ includeRevoked: z.enum(['true', 'false']).optional(), teamId: z.string().optional() }) });
    const rows = await app.db
      .select()
      .from(schema.apiKeys)
      .where(and(eq(schema.apiKeys.teamId, ctx.teamId!), query.includeRevoked === 'true' ? undefined : isNull(schema.apiKeys.revokedAt)))
      .orderBy(desc(schema.apiKeys.createdAt));
    return { items: rows.map(keyToDto) };
  });

  async function teamKey(teamId: string, id: string): Promise<ApiKeyRow> {
    const [row] = await app.db
      .select()
      .from(schema.apiKeys)
      .where(and(eq(schema.apiKeys.id, id), eq(schema.apiKeys.teamId, teamId)));
    if (!row) throw new AppError('NOT_FOUND', { messageFa: 'کلید API پیدا نشد.' });
    return row;
  }

  app.delete('/:id', { preHandler: app.requireUser }, async (req): Promise<OkResponse> => {
    const { params } = validate(req, { params: idParams });
    const ctx = await resolveOwnerContext(req, { requireTeam: true, permission: 'apikeys.manage' });
    const key = await teamKey(ctx.teamId!, params.id);
    if (!key.revokedAt) {
      await app.db.update(schema.apiKeys).set({ revokedAt: app.now() }).where(eq(schema.apiKeys.id, key.id));
      await writeAudit(app.db, auditFromRequest(req, { action: 'apikey.revoked', targetType: 'api_key', targetId: key.id, meta: { teamId: key.teamId, prefix: key.prefix } }));
    }
    return { ok: true };
  });

  /** Signing secret of the render webhooks sent for this key (HMAC-SHA256, see docs/api/public-api.md). */
  app.get('/:id/webhook-secret', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParams });
    const ctx = await resolveOwnerContext(req, { requireTeam: true, permission: 'apikeys.manage' });
    const key = await teamKey(ctx.teamId!, params.id);
    if (key.revokedAt) throw new AppError('CONFLICT', { messageFa: 'این کلید باطل شده است.' });
    return { apiKeyId: key.id, webhookSecret: webhookSecretFor(app.env.JWT_SECRET, key.id) };
  });
};

export default apikeysRoutes;
