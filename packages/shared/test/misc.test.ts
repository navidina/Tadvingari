import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AppError,
  createAssetBodySchema,
  errorBody,
  errorMessageFa,
  isAppError,
  jobChannel,
  jobInputSchemas,
  JOB_TYPES,
  loadEnv,
  otpVerifyBodySchema,
  queueForJobType,
  saveVersionBodySchema,
  emptyProjectDoc,
  teamCan,
  teamRoleAtLeast,
  textToVideoJobInputSchema,
  TOKEN_OPS,
  envList,
  envSchema,
  subscribeBodySchema,
} from '../src/index';

describe('errors', () => {
  it('AppError carries status and Persian message', () => {
    const e = new AppError('INSUFFICIENT_TOKENS', { details: { needed: 5 } });
    expect(e.status).toBe(402);
    expect(e.messageFa).toContain('توکن');
    expect(isAppError(e)).toBe(true);
    expect(isAppError(new Error('x'))).toBe(false);
    expect(e.toJSON()).toEqual({ error: { code: 'INSUFFICIENT_TOKENS', message: 'Insufficient tokens', messageFa: e.messageFa, details: { needed: 5 } } });
    expect(errorBody('NOT_FOUND').code).toBe('NOT_FOUND');
    expect(errorMessageFa('UNKNOWN_CODE')).toBe(errorMessageFa('INTERNAL'));
  });
});

describe('jobs', () => {
  it('maps job types to queues and token ops', () => {
    expect(queueForJobType('render')).toBe('render');
    for (const t of JOB_TYPES.filter((t) => t !== 'render')) expect(queueForJobType(t)).toBe('ai');
    expect([...JOB_TYPES].sort()).toEqual([...TOKEN_OPS].sort());
    expect(jobChannel('abc')).toBe('job:abc');
  });
  it('input schemas apply defaults', () => {
    expect(jobInputSchemas.transcribe.parse({ assetId: 'a1' })).toEqual({ assetId: 'a1', language: 'fa', applyToProject: true });
    expect(jobInputSchemas.video_gen.parse({ prompt: 'یک گربه در باران' })).toMatchObject({ durationSec: 5, confirmed: false, aspect: '9:16' });
    expect(textToVideoJobInputSchema.safeParse({}).success).toBe(false);
    expect(textToVideoJobInputSchema.safeParse({ productUrl: 'https://shop.ir/p/1' }).success).toBe(true);
  });
});

describe('roles', () => {
  it('orders team roles', () => {
    expect(teamRoleAtLeast('owner', 'admin')).toBe(true);
    expect(teamRoleAtLeast('viewer', 'editor')).toBe(false);
    expect(teamCan('editor', 'projects.edit')).toBe(true);
    expect(teamCan('editor', 'members.manage')).toBe(false);
  });
});

describe('API DTOs', () => {
  it('otp verify normalizes phone and Persian digits in code', () => {
    expect(otpVerifyBodySchema.parse({ phone: '+989121234567', code: '۱۲۳۴۵' })).toEqual({ phone: '09121234567', code: '12345' });
    expect(otpVerifyBodySchema.safeParse({ phone: '09121234567', code: '12a' }).success).toBe(false);
  });
  it('asset + project bodies', () => {
    expect(createAssetBodySchema.safeParse({ kind: 'video', filename: 'a.mp4', mime: 'video/mp4', sizeBytes: 10 }).success).toBe(true);
    const parsed = saveVersionBodySchema.parse({ doc: emptyProjectDoc() });
    expect(parsed.autosave).toBe(true);
    expect(subscribeBodySchema.safeParse({ planId: 'free' }).success).toBe(false);
  });
});

describe('env', () => {
  it('provides offline defaults', () => {
    const env = loadEnv({});
    expect(env.STORAGE_DRIVER).toBe('local');
    expect(env.STT_PROVIDER).toBe('mock');
    expect(env.API_PORT).toBe(4000);
    expect(env.ZARINPAL_SANDBOX).toBe(true);
    expect(env.S3_ENDPOINT).toBeUndefined();
    // SSRF guard is on by default, including development.
    expect(env.ALLOW_PRIVATE_FETCH).toBe(false);
    expect(loadEnv({ NODE_ENV: 'development' }).ALLOW_PRIVATE_FETCH).toBe(false);
    expect(loadEnv({ ALLOW_PRIVATE_FETCH: 'true' }).ALLOW_PRIVATE_FETCH).toBe(true);
  });
  it('.env.example lists every variable', () => {
    const example = readFileSync(fileURLToPath(new URL('../../../.env.example', import.meta.url)), 'utf8');
    const missing = Object.keys(envSchema.shape).filter((k) => !new RegExp(`^${k}=`, 'm').test(example));
    expect(missing).toEqual([]);
    expect(example).toMatch(/^ALLOW_PRIVATE_FETCH=false$/m);
  });
  it('coerces values and rejects invalid ones', () => {
    expect(loadEnv({ API_PORT: '5000', ZARINPAL_SANDBOX: 'false', S3_ENDPOINT: '' }).API_PORT).toBe(5000);
    expect(loadEnv({ ZARINPAL_SANDBOX: 'false' }).ZARINPAL_SANDBOX).toBe(false);
    expect(() => loadEnv({ STORAGE_DRIVER: 'ftp' })).toThrow(/STORAGE_DRIVER/);
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
    expect(envList(' a, b ,,c')).toEqual(['a', 'b', 'c']);
  });

  const prodBase = { NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), PAYMENT_GATEWAY: 'zarinpal', ZARINPAL_SANDBOX: 'false', TRUST_PROXY: 'loopback' };
  it('refuses free-credit payment setups in production unless ALLOW_TEST_PAYMENTS (staging)', () => {
    expect(loadEnv(prodBase).PAYMENT_GATEWAY).toBe('zarinpal');
    expect(() => loadEnv({ ...prodBase, PAYMENT_GATEWAY: undefined })).toThrow(/PAYMENT_GATEWAY=mock/);
    expect(() => loadEnv({ ...prodBase, PAYMENT_GATEWAY: 'mock' })).toThrow(/PAYMENT_GATEWAY=mock/);
    expect(() => loadEnv({ ...prodBase, ZARINPAL_SANDBOX: undefined })).toThrow(/ZARINPAL_SANDBOX/);
    expect(loadEnv({ ...prodBase, PAYMENT_GATEWAY: 'mock', ALLOW_TEST_PAYMENTS: 'true' }).PAYMENT_GATEWAY).toBe('mock');
    // Development and tests keep the offline defaults.
    expect(loadEnv({}).PAYMENT_GATEWAY).toBe('mock');
    expect(loadEnv({ NODE_ENV: 'test' }).ZARINPAL_SANDBOX).toBe(true);
  });
  it('parses TRUST_PROXY as proxy list / hop count and refuses trust-all in production', () => {
    expect(loadEnv({}).TRUST_PROXY).toBe(false);
    expect(loadEnv({ TRUST_PROXY: 'false' }).TRUST_PROXY).toBe(false);
    expect(loadEnv({ TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
    expect(loadEnv({ TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    expect(loadEnv({ TRUST_PROXY: 'loopback, 10.0.0.0/8' }).TRUST_PROXY).toEqual(['loopback', '10.0.0.0/8']);
    expect(() => loadEnv({ ...prodBase, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/);
  });
});
