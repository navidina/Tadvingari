import { errors as joseErrors, jwtVerify, SignJWT } from 'jose';
import { AppError, type UserRole } from '@tadvingari/shared';

export interface AccessTokenInput {
  userId: string;
  role: UserRole;
  sessionId?: string;
}

export interface JwtConfig {
  secret: string;
  issuer: string;
  ttlSec: number;
}

const encoder = new TextEncoder();
const keyCache = new Map<string, Uint8Array>();
function keyFor(secret: string): Uint8Array {
  let key = keyCache.get(secret);
  if (!key) {
    key = encoder.encode(secret);
    keyCache.set(secret, key);
  }
  return key;
}

/** Sign an HS256 access token: `{ sub, role, sid?, iss, iat, exp }`. */
export async function signAccessToken(input: AccessTokenInput, cfg: JwtConfig, now: Date = new Date()): Promise<string> {
  const iat = Math.floor(now.getTime() / 1000);
  const jwt = new SignJWT({ role: input.role, ...(input.sessionId ? { sid: input.sessionId } : {}) })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(input.userId)
    .setIssuer(cfg.issuer)
    .setIssuedAt(iat)
    .setExpirationTime(iat + cfg.ttlSec);
  return jwt.sign(keyFor(cfg.secret));
}

export interface VerifiedAccessToken {
  userId: string;
  role: UserRole;
  sessionId?: string;
  expiresAt: Date;
}

/** Verify an access token. Throws AppError TOKEN_EXPIRED / TOKEN_INVALID. */
export async function verifyAccessToken(token: string, cfg: Pick<JwtConfig, 'secret' | 'issuer'>, now: Date = new Date()): Promise<VerifiedAccessToken> {
  try {
    const { payload } = await jwtVerify(token, keyFor(cfg.secret), {
      issuer: cfg.issuer,
      algorithms: ['HS256'],
      currentDate: now,
    });
    const role = payload.role;
    if (typeof payload.sub !== 'string' || (role !== 'user' && role !== 'admin') || typeof payload.exp !== 'number') {
      throw new AppError('TOKEN_INVALID');
    }
    return {
      userId: payload.sub,
      role,
      sessionId: typeof payload.sid === 'string' ? payload.sid : undefined,
      expiresAt: new Date(payload.exp * 1000),
    };
  } catch (err) {
    if (err instanceof AppError) throw err;
    if (err instanceof joseErrors.JWTExpired) throw new AppError('TOKEN_EXPIRED', { cause: err });
    throw new AppError('TOKEN_INVALID', { cause: err });
  }
}
