import { z } from 'zod';

/*
 * Server environment (api + worker + scripts). Every variable is documented in `.env.example`.
 * Defaults make the whole product run locally with all providers = mock and no network.
 * Isomorphic: pass the source explicitly (`loadEnv(process.env)`).
 */

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase())));

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // Core infrastructure
  DATABASE_URL: z.string().default('postgres://tadvingari:tadvingari@localhost:5432/tadvingari'),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  // HTTP
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: z.coerce.number().int().default(4000),
  PUBLIC_BASE_URL: z.string().default('http://localhost:4000'),
  WEB_BASE_URL: z.string().default('http://localhost:3000'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  /**
   * Which reverse proxies may set X-Forwarded-For (Fastify `trustProxy`). `false` (default) = none;
   * a comma-separated list of addresses/CIDRs or proxy-addr names (`loopback`, `uniquelocal`,
   * `linklocal`) = only those hops; a number = that many hops. `true` (trust every hop) makes
   * `req.ip` the client-chosen leftmost entry, so production refuses it (see loadEnv).
   */
  TRUST_PROXY: z
    .union([z.boolean(), z.number(), z.string()])
    .default(false)
    .transform((v): boolean | number | string[] => {
      if (typeof v === 'boolean' || typeof v === 'number') return v;
      const t = v.trim().toLowerCase();
      if (['', '0', 'false', 'no', 'off'].includes(t)) return false;
      if (['true', 'yes', 'on'].includes(t)) return true;
      if (/^\d+$/.test(t)) return Number(t);
      return envList(v);
    }),
  /**
   * SSRF guard switch for server-side fetches of user-supplied URLs (product links and their
   * images, render webhook callbacks). false (default, also in development) = private, loopback and
   * link-local hosts are refused. Set true ONLY in automated tests that serve fixtures on 127.0.0.1.
   */
  ALLOW_PRIVATE_FETCH: bool.default(false),

  // Auth
  JWT_SECRET: z.string().min(32).default('dev-only-insecure-jwt-secret-change-me-0123456789'),
  JWT_ISSUER: z.string().default('tadvingari'),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().positive().default(15 * 60),
  REFRESH_TOKEN_TTL_SEC: z.coerce.number().int().positive().default(30 * 24 * 3600),
  OTP_TTL_SEC: z.coerce.number().int().positive().default(120),
  OTP_LENGTH: z.coerce.number().int().min(4).max(8).default(6),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_RESEND_COOLDOWN_SEC: z.coerce.number().int().nonnegative().default(60),
  /** Comma-separated mobiles that become admins on first login. */
  ADMIN_PHONES: z.string().default('09120000000'),

  // Storage
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('./storage-data'),
  S3_ENDPOINT: optionalString,
  S3_REGION: z.string().default('default'),
  S3_BUCKET: z.string().default('tadvingari'),
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  S3_FORCE_PATH_STYLE: bool.default(true),
  /** Public CDN base for objects, if the bucket is fronted by a CDN. */
  S3_PUBLIC_URL: optionalString,
  SIGNED_URL_TTL_SEC: z.coerce.number().int().positive().default(3600),

  // SMS
  SMS_PROVIDER: z.enum(['console', 'kavenegar']).default('console'),
  KAVENEGAR_API_KEY: optionalString,
  KAVENEGAR_OTP_TEMPLATE: z.string().default('tadvingari-otp'),
  KAVENEGAR_SENDER: optionalString,

  // Payments
  PAYMENT_GATEWAY: z.enum(['mock', 'zarinpal']).default('mock'),
  ZARINPAL_MERCHANT_ID: optionalString,
  ZARINPAL_SANDBOX: bool.default(true),
  /**
   * Staging-only escape hatch: allow the mock gateway / Zarinpal sandbox with NODE_ENV=production.
   * Both credit tokens without real money, so loadEnv refuses them in production unless this is true.
   */
  ALLOW_TEST_PAYMENTS: bool.default(false),
  PAYMENT_CALLBACK_URL: z.string().default('http://localhost:4000/v1/payments/callback'),
  VAT_PERCENT: z.coerce.number().min(0).max(100).default(10),
  SELLER_LEGAL_NAME: z.string().default('تدوین‌گر'),
  SELLER_NATIONAL_ID: optionalString,
  SELLER_ECONOMIC_CODE: optionalString,
  SELLER_ADDRESS: optionalString,
  SELLER_POSTAL_CODE: optionalString,
  SELLER_PHONE: optionalString,

  // AI providers
  STT_PROVIDER: z.enum(['mock', 'whisper-service', 'openai-compatible']).default('mock'),
  WHISPER_SERVICE_URL: z.string().default('http://localhost:8001'),
  STT_OPENAI_BASE_URL: optionalString,
  STT_OPENAI_API_KEY: optionalString,
  STT_MODEL: z.string().default('whisper-1'),
  LLM_PROVIDER: z.enum(['mock', 'anthropic', 'openai-compatible']).default('mock'),
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_BASE_URL: z.string().default('https://api.anthropic.com'),
  ANTHROPIC_MODEL: z.string().default('claude-sonnet-4-5'),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  OPENAI_API_KEY: optionalString,
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  TTS_PROVIDER: z.string().default('mock'),
  TTS_BASE_URL: optionalString,
  TTS_API_KEY: optionalString,
  TRANSLATION_PROVIDER: z.string().default('mock'),
  IMAGE_PROVIDER: z.string().default('mock'),
  IMAGE_API_URL: optionalString,
  IMAGE_API_KEY: optionalString,
  VIDEO_PROVIDER: z.string().default('mock'),
  VIDEO_API_URL: optionalString,
  VIDEO_API_KEY: optionalString,
  BG_REMOVAL_PROVIDER: z.string().default('mock'),
  BG_REMOVAL_API_URL: optionalString,
  BG_REMOVAL_API_KEY: optionalString,

  // Rendering
  HYPERFRAMES_BROWSER_PATH: optionalString,
  HYPERFRAMES_NO_TELEMETRY: z.string().default('1'),
  HYPERFRAMES_NO_UPDATE_CHECK: z.string().default('1'),
  HYPERFRAMES_SKIP_SKILLS: z.string().default('1'),
  RENDER_WORKDIR: z.string().default('./.renders'),
  RENDER_CONCURRENCY: z.coerce.number().int().positive().default(1),
  RENDER_TIMEOUT_SEC: z.coerce.number().int().positive().default(30 * 60),
  AI_CONCURRENCY: z.coerce.number().int().positive().default(4),
  /** Comma-separated queues this worker process consumes ('render', 'ai'). */
  WORKER_QUEUES: z.string().default('render,ai'),
  /** BullMQ key prefix shared by api and worker. */
  QUEUE_PREFIX: z.string().default('tadv'),

  // Token pricing (seed defaults; DB pricing_config overrides at runtime)
  FX_RATE_RIAL_PER_USD: z.coerce.number().positive().default(1_000_000),
  FX_RATE_BUFFER: z.coerce.number().min(0).max(5).default(0.15),
  TOKEN_MARGIN: z.coerce.number().positive().default(2.5),
  TOKEN_COST_USD: z.coerce.number().positive().default(0.01),
});

export type Env = z.output<typeof envSchema>;

/** Parse and validate an environment record; throws with a readable message on invalid input. */
export function loadEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join('\n')}`);
  }
  const env = result.data;
  if (env.NODE_ENV === 'production' && env.JWT_SECRET.startsWith('dev-only-')) {
    throw new Error('Invalid environment:\n  JWT_SECRET must be set in production');
  }
  if (env.NODE_ENV === 'production' && !env.ALLOW_TEST_PAYMENTS) {
    // Mock and sandbox payments verify without money changing hands → free tokens and plans.
    if (env.PAYMENT_GATEWAY === 'mock') {
      throw new Error('Invalid environment:\n  PAYMENT_GATEWAY=mock is not allowed in production (set ALLOW_TEST_PAYMENTS=true for staging)');
    }
    if (env.ZARINPAL_SANDBOX) {
      throw new Error('Invalid environment:\n  ZARINPAL_SANDBOX=true is not allowed in production (set ALLOW_TEST_PAYMENTS=true for staging)');
    }
  }
  if (env.NODE_ENV === 'production' && env.TRUST_PROXY === true) {
    throw new Error(
      'Invalid environment:\n  TRUST_PROXY=true trusts a client-supplied X-Forwarded-For in production; list the proxy addresses instead (e.g. TRUST_PROXY=loopback,uniquelocal)',
    );
  }
  return env;
}

/** Comma-separated env list → trimmed non-empty array. */
export function envList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
