import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gt, isNull, schema, sql } from '@tadvingari/db';
import { AppError, maskPhone, toPersianDigits } from '@tadvingari/shared';
import { randomNumericCode, safeEqual } from '../lib/crypto';

/*
 * Phone OTP login.
 *   - codes are OTP_LENGTH digits (default 6), stored as HMAC-SHA256(server secret, phone:code) so a DB
 *     leak does not reveal them (a bare SHA-256 of 6 digits is trivially brute-forced);
 *   - expire after OTP_TTL_SEC (120 s); OTP_MAX_ATTEMPTS (5) wrong guesses burn the code;
 *   - a new code invalidates the previous ones; resend cooldown OTP_RESEND_COOLDOWN_SEC (60 s);
 *   - DB counters cap codes per phone (5/hour, 10/day) and per IP (20/hour) on top of the
 *     per-route @fastify/rate-limit limits. Checks + insert run under a per-phone advisory lock.
 */

export const OTP_LIMITS = {
  perPhonePerHour: 5,
  perPhonePerDay: 10,
  perIpPerHour: 20,
} as const;

export function hashOtp(secret: string, phone: string, code: string): string {
  return createHmac('sha256', secret).update(`otp:${phone}:${code}`).digest('hex');
}

function rateLimited(retryAfterSec: number, messageFa: string, scope: string): AppError {
  return new AppError('RATE_LIMITED', { messageFa, details: { retryAfterSec: Math.max(1, Math.ceil(retryAfterSec)), scope } });
}

export interface OtpIssued {
  code: string;
  expiresInSec: number;
  resendInSec: number;
}

export async function requestOtp(app: FastifyInstance, input: { phone: string; ip: string | null; now: Date }): Promise<OtpIssued> {
  const { env } = app;
  const { phone, ip, now } = input;
  const code = randomNumericCode(env.OTP_LENGTH);
  const hourAgo = new Date(now.getTime() - 3600_000);
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const t = schema.otpCodes;

  const rowId = await app.db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`otp:${phone}`}))`);
    const [last] = await tx.select({ createdAt: t.createdAt }).from(t).where(eq(t.phone, phone)).orderBy(desc(t.createdAt)).limit(1);
    if (last) {
      const elapsed = (now.getTime() - last.createdAt.getTime()) / 1000;
      if (elapsed < env.OTP_RESEND_COOLDOWN_SEC) {
        const wait = Math.ceil(env.OTP_RESEND_COOLDOWN_SEC - elapsed);
        throw new AppError('OTP_COOLDOWN', {
          messageFa: `برای دریافت کد جدید ${toPersianDigits(wait)} ثانیه صبر کنید.`,
          details: { retryAfterSec: wait },
        });
      }
    }
    const [phoneCounts] = await tx
      .select({
        hour: sql<number>`count(*) FILTER (WHERE ${t.createdAt} > ${hourAgo})::int`,
        day: sql<number>`count(*)::int`,
        oldestInHour: sql<Date | null>`min(${t.createdAt}) FILTER (WHERE ${t.createdAt} > ${hourAgo})`,
      })
      .from(t)
      .where(and(eq(t.phone, phone), gt(t.createdAt, dayAgo)));
    if ((phoneCounts?.hour ?? 0) >= OTP_LIMITS.perPhonePerHour) {
      const oldest = phoneCounts?.oldestInHour ? new Date(phoneCounts.oldestInHour) : now;
      throw rateLimited((oldest.getTime() + 3600_000 - now.getTime()) / 1000, 'تعداد درخواست کد برای این شماره زیاد است؛ کمی بعد دوباره تلاش کنید.', 'phone_hour');
    }
    if ((phoneCounts?.day ?? 0) >= OTP_LIMITS.perPhonePerDay) {
      throw rateLimited(3600, 'سقف درخواست کد امروز برای این شماره پر شده است؛ فردا دوباره تلاش کنید.', 'phone_day');
    }
    if (ip) {
      const [ipCount] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(t)
        .where(and(eq(t.ip, ip), gt(t.createdAt, hourAgo)));
      if ((ipCount?.n ?? 0) >= OTP_LIMITS.perIpPerHour) {
        throw rateLimited(600, 'تعداد درخواست‌ها از این شبکه زیاد است؛ کمی بعد دوباره تلاش کنید.', 'ip_hour');
      }
    }
    // A new code supersedes older unused ones.
    await tx
      .update(t)
      .set({ expiresAt: now })
      .where(and(eq(t.phone, phone), isNull(t.consumedAt), gt(t.expiresAt, now)));
    const [row] = await tx
      .insert(t)
      .values({
        phone,
        codeHash: hashOtp(env.JWT_SECRET, phone, code),
        purpose: 'login',
        expiresAt: new Date(now.getTime() + env.OTP_TTL_SEC * 1000),
        ip,
        createdAt: now,
      })
      .returning({ id: t.id });
    return row!.id;
  });

  try {
    await app.sms.sendOtp(phone, code);
  } catch (err) {
    // Do not leave a code that blocks resend (cooldown) when the SMS never left.
    await app.db.delete(t).where(eq(t.id, rowId));
    app.log.error({ err, phone: maskPhone(phone) }, 'otp sms failed');
    throw new AppError('SERVICE_UNAVAILABLE', { messageFa: 'ارسال پیامک ناموفق بود؛ لطفاً چند لحظه بعد دوباره تلاش کنید.' });
  }
  return { code, expiresInSec: env.OTP_TTL_SEC, resendInSec: env.OTP_RESEND_COOLDOWN_SEC };
}

type VerifyOutcome = { ok: true } | { ok: false; error: AppError };

/** Check a code; burns it on success. Throws OTP_INVALID / OTP_EXPIRED / OTP_TOO_MANY_ATTEMPTS. */
export async function verifyOtp(app: FastifyInstance, input: { phone: string; code: string; now: Date }): Promise<void> {
  const { env } = app;
  const { phone, code, now } = input;
  const t = schema.otpCodes;
  // Wrong guesses must be committed, so the transaction returns an outcome instead of throwing.
  const outcome = await app.db.transaction(async (tx): Promise<VerifyOutcome> => {
    const [row] = await tx
      .select()
      .from(t)
      .where(and(eq(t.phone, phone), isNull(t.consumedAt), eq(t.purpose, 'login')))
      .orderBy(desc(t.createdAt))
      .limit(1)
      .for('update');
    if (!row || row.expiresAt.getTime() <= now.getTime()) return { ok: false, error: new AppError('OTP_EXPIRED') };
    if (row.attempts >= env.OTP_MAX_ATTEMPTS) return { ok: false, error: new AppError('OTP_TOO_MANY_ATTEMPTS') };
    const match = safeEqual(row.codeHash, hashOtp(env.JWT_SECRET, phone, code));
    if (!match) {
      const attempts = row.attempts + 1;
      await tx.update(t).set({ attempts }).where(eq(t.id, row.id));
      const left = Math.max(0, env.OTP_MAX_ATTEMPTS - attempts);
      if (left === 0) return { ok: false, error: new AppError('OTP_TOO_MANY_ATTEMPTS', { details: { attemptsLeft: 0 } }) };
      return {
        ok: false,
        error: new AppError('OTP_INVALID', {
          messageFa: `کد تأیید اشتباه است؛ ${toPersianDigits(left)} بار دیگر می‌توانید تلاش کنید.`,
          details: { attemptsLeft: left },
        }),
      };
    }
    await tx.update(t).set({ consumedAt: now, attempts: row.attempts + 1 }).where(eq(t.id, row.id));
    return { ok: true };
  });
  if (!outcome.ok) throw outcome.error;
}
