import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  AppError,
  iranMobileSchema,
  logoutBodySchema,
  otpRequestBodySchema,
  otpVerifyBodySchema,
  refreshBodySchema,
  type OkResponse,
  type OtpRequestResponse,
  type OtpVerifyResponse,
  type RefreshResponse,
} from '@tadvingari/shared';
import { ConsoleSmsSender } from '../../lib/sms';
import { validate } from '../../lib/validate';
import { loginOrCreateUser, userToDto } from '../../services/accounts';
import { requestOtp, verifyOtp } from '../../services/otp';
import { issueSession, listSessions, revokeAllSessions, revokeSessionById, revokeSessionByToken, rotateSession } from '../../services/sessions';

const verifyQuerySchema = z.object({ ref: z.string().trim().max(32).optional() });
const sessionParamsSchema = z.object({ id: z.uuid() });

/**
 * Route area `auth` — phone OTP login (request/verify), refresh-token rotation, logout, sessions.
 * Mounted at `/v1/auth`.
 */
const authRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'auth' }));

  const exposeDevCode = app.env.NODE_ENV !== 'production' && app.env.SMS_PROVIDER === 'console';

  /** Send a login code by SMS. Per-IP route limit + per-phone/IP DB counters + resend cooldown. */
  app.post(
    '/otp/request',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req): Promise<OtpRequestResponse> => {
      const { body } = validate(req, { body: otpRequestBodySchema });
      const issued = await requestOtp(app, { phone: body.phone, ip: req.ip ?? null, now: app.now() });
      return {
        sent: true,
        expiresInSec: issued.expiresInSec,
        resendInSec: issued.resendInSec,
        ...(exposeDevCode && app.sms instanceof ConsoleSmsSender ? { devCode: issued.code } : {}),
      };
    },
  );

  /** Verify the code → tokens. Creates the account (wallet, free grant, referral) on first login. */
  app.post(
    '/otp/verify',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req): Promise<OtpVerifyResponse> => {
      const { body, query } = validate(req, { body: otpVerifyBodySchema, query: verifyQuerySchema });
      const now = app.now();
      await verifyOtp(app, { phone: body.phone, code: body.code, now });
      const { user, isNew } = await loginOrCreateUser(app, {
        phone: body.phone,
        referralCode: body.referralCode ?? query.ref,
        now,
        log: (err, msg) => req.log.warn({ err }, msg),
      });
      const tokens = await issueSession(app, user, { userAgent: req.headers['user-agent'] ?? null, ip: req.ip ?? null }, now);
      return {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresIn: tokens.expiresIn,
        user: await userToDto(app.db, app.storage, user),
        isNewUser: isNew,
      };
    },
  );

  /** Rotate a refresh token (single use; reuse revokes the whole session). */
  app.post('/refresh', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req): Promise<RefreshResponse> => {
    const { body } = validate(req, { body: refreshBodySchema });
    return rotateSession(app, body.refreshToken, { userAgent: req.headers['user-agent'] ?? null, ip: req.ip ?? null }, app.now());
  });

  /** End the session of the given refresh token. Idempotent. */
  app.post('/logout', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req): Promise<OkResponse> => {
    const { body } = validate(req, { body: logoutBodySchema });
    await revokeSessionByToken(app, body.refreshToken, app.now());
    return { ok: true };
  });

  /** End every session of the signed-in user. */
  app.post('/logout-all', { preHandler: app.requireUser }, async (req) => {
    const revoked = await revokeAllSessions(app.db, req.user!.id, app.now());
    return { ok: true as const, revoked };
  });

  app.get('/sessions', { preHandler: app.requireUser }, async (req) => ({
    items: await listSessions(app, req.user!.id, req.user!.sessionId, app.now()),
  }));

  app.delete('/sessions/:id', { preHandler: app.requireUser }, async (req): Promise<OkResponse> => {
    const { params } = validate(req, { params: sessionParamsSchema });
    const n = await revokeSessionById(app, req.user!.id, params.id, app.now());
    if (n === 0) throw new AppError('NOT_FOUND', { messageFa: 'نشست پیدا نشد.' });
    return { ok: true };
  });

  // Dev/test only: read the last code sent by the console SMS sender (never registered in production).
  if (exposeDevCode) {
    app.get('/dev/last-code', async (req) => {
      const { query } = validate(req, { query: z.object({ phone: iranMobileSchema }) });
      const sms = app.sms;
      if (!(sms instanceof ConsoleSmsSender)) throw new AppError('NOT_FOUND');
      const code = sms.lastCodeFor(query.phone);
      if (!code) throw new AppError('NOT_FOUND', { messageFa: 'کدی برای این شماره ارسال نشده است.' });
      return { phone: query.phone, code };
    });
  }
};

export default authRoutes;
