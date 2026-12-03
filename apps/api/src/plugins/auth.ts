import type { FastifyInstance, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import fp from 'fastify-plugin';
import { and, eq, isNull, schema } from '@tadvingari/db';
import { AppError, type ApiKeyScope } from '@tadvingari/shared';
import { sha256 } from '../lib/crypto';
import { verifyAccessToken } from '../lib/jwt';
import type { AuthUser } from '../types';

function bearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m ? m[1]!.trim() : null;
}

async function authPlugin(app: FastifyInstance): Promise<void> {
  app.decorateRequest('user', null);
  app.decorateRequest('apiKey', null);

  const jwtCfg = { secret: app.env.JWT_SECRET, issuer: app.env.JWT_ISSUER };

  async function authenticate(req: FastifyRequest): Promise<AuthUser> {
    const token = bearerToken(req);
    if (!token) throw new AppError('UNAUTHORIZED');
    const v = await verifyAccessToken(token, jwtCfg, app.now());
    return { id: v.userId, role: v.role, sessionId: v.sessionId };
  }

  const requireUser: preHandlerAsyncHookHandler = async (req) => {
    req.user = await authenticate(req);
  };

  const optionalUser: preHandlerAsyncHookHandler = async (req) => {
    if (!bearerToken(req)) return;
    try {
      req.user = await authenticate(req);
    } catch {
      req.user = null;
    }
  };

  const requireAdmin: preHandlerAsyncHookHandler = async (req) => {
    const user = await authenticate(req);
    if (user.role !== 'admin') throw new AppError('FORBIDDEN');
    // Re-check the DB so a demoted admin loses access before the token expires.
    const [row] = await app.db
      .select({ role: schema.users.role, status: schema.users.status })
      .from(schema.users)
      .where(eq(schema.users.id, user.id))
      .limit(1);
    if (!row || row.role !== 'admin' || row.status !== 'active') throw new AppError('FORBIDDEN');
    req.user = user;
  };

  const requireApiKey = (scope?: ApiKeyScope): preHandlerAsyncHookHandler => {
    return async (req) => {
      const raw = req.headers['x-api-key'];
      const key = Array.isArray(raw) ? raw[0] : raw;
      if (!key) throw new AppError('API_KEY_INVALID', { status: 401 });
      const now = app.now();
      const [row] = await app.db
        .select({
          id: schema.apiKeys.id,
          teamId: schema.apiKeys.teamId,
          scopes: schema.apiKeys.scopes,
          expiresAt: schema.apiKeys.expiresAt,
        })
        .from(schema.apiKeys)
        .where(and(eq(schema.apiKeys.keyHash, sha256(key)), isNull(schema.apiKeys.revokedAt)))
        .limit(1);
      if (!row || (row.expiresAt && row.expiresAt.getTime() <= now.getTime())) throw new AppError('API_KEY_INVALID');
      if (scope && !row.scopes.includes(scope)) throw new AppError('FORBIDDEN', { details: { requiredScope: scope } });
      req.apiKey = { id: row.id, teamId: row.teamId, scopes: row.scopes };
      // Best-effort usage timestamp; never fail the request on it.
      app.db
        .update(schema.apiKeys)
        .set({ lastUsedAt: now })
        .where(eq(schema.apiKeys.id, row.id))
        .catch((err: unknown) => req.log.warn({ err }, 'api key lastUsedAt update failed'));
    };
  };

  app.decorate('requireUser', requireUser);
  app.decorate('optionalUser', optionalUser);
  app.decorate('requireAdmin', requireAdmin);
  app.decorate('requireApiKey', requireApiKey);
}

export default fp(authPlugin, { name: 'tadvingari-auth', dependencies: ['tadvingari-core'] });
