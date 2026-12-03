import { z } from 'zod';
import { iranMobileSchema } from '../phone';
import { userDtoSchema } from './users';

/** POST /v1/auth/otp/request */
export const otpRequestBodySchema = z.object({ phone: iranMobileSchema });
export type OtpRequestBody = z.input<typeof otpRequestBodySchema>;

export const otpRequestResponseSchema = z.object({
  sent: z.literal(true),
  /** Seconds until the code expires. */
  expiresInSec: z.number().int(),
  /** Seconds before another code may be requested. */
  resendInSec: z.number().int(),
  /** Only returned when SMS_PROVIDER=console and NODE_ENV!=production (dev/test convenience). */
  devCode: z.string().optional(),
});
export type OtpRequestResponse = z.infer<typeof otpRequestResponseSchema>;

/** POST /v1/auth/otp/verify */
export const otpVerifyBodySchema = z.object({
  phone: iranMobileSchema,
  code: z
    .string()
    .trim()
    .transform((v) => v.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))))
    .pipe(z.string().regex(/^\d{4,8}$/)),
  /** Optional referral code captured at signup. */
  referralCode: z.string().trim().max(32).optional(),
});
export type OtpVerifyBody = z.input<typeof otpVerifyBodySchema>;

export const authTokensSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  /** Access token lifetime in seconds. */
  expiresIn: z.number().int(),
});
export type AuthTokens = z.infer<typeof authTokensSchema>;

export const otpVerifyResponseSchema = authTokensSchema.extend({
  user: userDtoSchema,
  isNewUser: z.boolean(),
});
export type OtpVerifyResponse = z.infer<typeof otpVerifyResponseSchema>;

/** POST /v1/auth/refresh — rotates the refresh token. */
export const refreshBodySchema = z.object({ refreshToken: z.string().min(10) });
export type RefreshBody = z.infer<typeof refreshBodySchema>;
export const refreshResponseSchema = authTokensSchema;
export type RefreshResponse = AuthTokens;

/** POST /v1/auth/logout — revokes the given refresh token. */
export const logoutBodySchema = z.object({ refreshToken: z.string().min(10) });
export type LogoutBody = z.infer<typeof logoutBodySchema>;

/** Claims inside the access JWT (HS256). `sub` = user id. */
export interface AccessTokenClaims {
  sub: string;
  role: 'user' | 'admin';
  /** Session id (refresh token family). */
  sid?: string;
}
