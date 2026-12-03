import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { and, eq, isNull, schema } from '@tadvingari/db';
import { AppError, invoiceBuyerSchema, toPersianDigits, updateMeBodySchema, type InvoiceBuyer, type MeResponse, type OkResponse, type UserDto } from '@tadvingari/shared';
import { resolveOwnerContext } from '../../lib/context';
import { validate } from '../../lib/validate';
import { ACCOUNT_DELETION_GRACE_DAYS, cancelAccountDeletion, requestAccountDeletion } from '../../services/account-deletion';
import { listUserTeams, requireActiveUser, userToDto } from '../../services/accounts';
import { writeAudit } from '../../services/audit';
import { getCaptionDataConsent, setCaptionDataConsent } from '../../services/caption-corrections';
import { usageSummary } from '../../services/usage';

const deletionBodySchema = z.object({ reason: z.string().trim().max(1000).optional() });
const dataConsentBodySchema = z.object({ captionCorrections: z.boolean() }).strict();

/** GET /v1/users/me — MeResponse plus profile extras (legal info, pending deletion). */
export type MeResponseExtended = MeResponse & { legalInfo: InvoiceBuyer | null; deletionRequestedAt: string | null; deletionScheduledFor: string | null };

/**
 * Route area `users` — current user profile (GET/PATCH /me), invoice legal info, usage summary,
 * account deletion request. Mounted at `/v1/users`.
 */
const usersRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'users' }));

  app.get('/me', { preHandler: app.requireUser }, async (req): Promise<MeResponseExtended> => {
    const u = await requireActiveUser(app.db, req.user!.id);
    const requested = u.deletionRequestedAt;
    return {
      user: await userToDto(app.db, app.storage, u),
      teams: await listUserTeams(app.db, u.id),
      legalInfo: u.legalInfo ?? null,
      deletionRequestedAt: requested?.toISOString() ?? null,
      deletionScheduledFor: requested ? new Date(requested.getTime() + ACCOUNT_DELETION_GRACE_DAYS * 86_400_000).toISOString() : null,
    };
  });

  app.patch('/me', { preHandler: app.requireUser }, async (req): Promise<{ user: UserDto }> => {
    const { body } = validate(req, { body: updateMeBodySchema });
    const user = await requireActiveUser(app.db, req.user!.id);
    if (body.avatarAssetId) {
      const [asset] = await app.db
        .select({ kind: schema.assets.kind, status: schema.assets.status, userId: schema.assets.userId, ownerType: schema.assets.ownerType })
        .from(schema.assets)
        .where(and(eq(schema.assets.id, body.avatarAssetId), isNull(schema.assets.deletedAt)));
      if (!asset || asset.userId !== user.id || asset.ownerType !== 'user') {
        throw new AppError('VALIDATION_ERROR', { messageFa: 'تصویر انتخاب‌شده پیدا نشد.', details: { field: 'avatarAssetId' } });
      }
      if (asset.kind !== 'image') throw new AppError('VALIDATION_ERROR', { messageFa: 'تصویر پروفایل باید یک فایل تصویری باشد.', details: { field: 'avatarAssetId' } });
    }
    const patch: Partial<typeof schema.users.$inferInsert> = {};
    if (body.name !== undefined) patch.name = body.name;
    if (body.email !== undefined) patch.email = body.email.toLowerCase();
    if (body.avatarAssetId !== undefined) patch.avatarAssetId = body.avatarAssetId;
    if (Object.keys(patch).length === 0) return { user: await userToDto(app.db, app.storage, user) };
    const [updated] = await app.db.update(schema.users).set(patch).where(eq(schema.users.id, user.id)).returning();
    return { user: await userToDto(app.db, app.storage, updated!) };
  });

  /** Default buyer legal info used to prefill official invoices (فاکتور رسمی). */
  app.get('/me/legal', { preHandler: app.requireUser }, async (req) => {
    const u = await requireActiveUser(app.db, req.user!.id);
    return { legalInfo: u.legalInfo ?? null };
  });

  app.put('/me/legal', { preHandler: app.requireUser }, async (req) => {
    const { body } = validate(req, { body: invoiceBuyerSchema });
    if (body.buyerType === 'company' && !body.nationalId) {
      throw new AppError('VALIDATION_ERROR', { messageFa: 'برای فاکتور شرکتی، شناسهٔ ملی شرکت لازم است.', details: { issues: [{ path: 'nationalId', message: 'required for companies', code: 'custom' }] } });
    }
    await requireActiveUser(app.db, req.user!.id);
    await app.db.update(schema.users).set({ legalInfo: body }).where(eq(schema.users.id, req.user!.id));
    await writeAudit(app.db, { actorType: 'user', actorId: req.user!.id, action: 'user.legal_info_updated', targetType: 'user', targetId: req.user!.id, ip: req.ip });
    return { legalInfo: body };
  });

  app.delete('/me/legal', { preHandler: app.requireUser }, async (req): Promise<OkResponse> => {
    await app.db.update(schema.users).set({ legalInfo: null }).where(eq(schema.users.id, req.user!.id));
    return { ok: true };
  });

  /**
   * Opt-in data donation (privacy policy §3.4): keep this user's caption corrections of personal
   * projects as speech-to-text training samples. Revoking erases the stored corrections.
   */
  app.get('/me/data-consent', { preHandler: app.requireUser }, async (req) => {
    await requireActiveUser(app.db, req.user!.id);
    return getCaptionDataConsent(app.db, req.user!.id);
  });

  app.put('/me/data-consent', { preHandler: app.requireUser }, async (req) => {
    const { body } = validate(req, { body: dataConsentBodySchema });
    await requireActiveUser(app.db, req.user!.id);
    const r = await setCaptionDataConsent(app.db, req.user!.id, body.captionCorrections, app.now());
    await writeAudit(app.db, {
      actorType: 'user',
      actorId: req.user!.id,
      action: body.captionCorrections ? 'user.caption_data_consent_granted' : 'user.caption_data_consent_revoked',
      targetType: 'user',
      targetId: req.user!.id,
      meta: body.captionCorrections ? {} : { erasedTranscripts: r.erasedTranscripts },
      ip: req.ip,
    });
    return {
      ...r,
      messageFa: body.captionCorrections
        ? 'سپاس! اصلاح‌های زیرنویس پروژه‌های شخصی شما برای بهبود دقت زیرنویس فارسی نگه‌داری می‌شود.'
        : 'رضایت لغو شد و اصلاح‌های ذخیره‌شده حذف شدند.',
    };
  });

  /** Render minutes / tokens / jobs this Jalali month. Team usage with `X-Team-Id`. */
  app.get('/me/usage', { preHandler: app.requireUser }, async (req) => {
    const ctx = await resolveOwnerContext(req);
    return usageSummary(app.db, ctx, app.now());
  });

  /** Ask to delete the account (processed after a grace period; cancelable until then). */
  app.post('/me/deletion-request', { preHandler: app.requireUser, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } }, async (req) => {
    const { body } = validate(req, { body: deletionBodySchema });
    await requireActiveUser(app.db, req.user!.id);
    const r = await requestAccountDeletion(app.db, { userId: req.user!.id, reason: body.reason ?? null, ip: req.ip, now: app.now() });
    return {
      deletionRequestedAt: r.requestedAt.toISOString(),
      deletionScheduledFor: r.scheduledFor.toISOString(),
      messageFa: `درخواست حذف حساب ثبت شد. تا ${toPersianDigits(ACCOUNT_DELETION_GRACE_DAYS)} روز می‌توانید آن را لغو کنید.`,
    };
  });

  app.delete('/me/deletion-request', { preHandler: app.requireUser }, async (req): Promise<OkResponse> => {
    const canceled = await cancelAccountDeletion(app.db, { userId: req.user!.id, ip: req.ip });
    if (!canceled) throw new AppError('NOT_FOUND', { messageFa: 'درخواست حذف فعالی وجود ندارد.' });
    return { ok: true };
  });

};

export default usersRoutes;
