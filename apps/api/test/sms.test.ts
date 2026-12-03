import { describe, expect, it } from 'vitest';
import { ConsoleSmsSender, createSmsSender, KavenegarSmsSender } from '../src/app';

describe('sms', () => {
  it('console sender records codes', async () => {
    const logs: string[] = [];
    const s = new ConsoleSmsSender((m) => logs.push(m));
    await s.sendOtp('09121234567', '12345');
    expect(s.lastCodeFor('09121234567')).toBe('12345');
    expect(logs[0]).toContain('0912***4567');
  });

  it('kavenegar sender calls the verify lookup API', async () => {
    const calls: string[] = [];
    const fakeFetch = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ return: { status: 200, message: 'تایید شد' }, entries: [] }), { status: 200 });
    }) as typeof fetch;
    const s = new KavenegarSmsSender('KEY', 'otp-tpl', fakeFetch);
    await s.sendOtp('09121234567', '54321');
    expect(calls[0]).toBe('https://api.kavenegar.com/v1/KEY/verify/lookup.json?receptor=09121234567&token=54321&template=otp-tpl');

    const failing = new KavenegarSmsSender('KEY', 'tpl', (async () => new Response(JSON.stringify({ return: { status: 418, message: 'bad' } }), { status: 200 })) as typeof fetch);
    await expect(failing.sendOtp('09121234567', '1')).rejects.toThrow(/418/);
  });

  it('factory picks provider from env', () => {
    expect(createSmsSender({ SMS_PROVIDER: 'console', KAVENEGAR_API_KEY: undefined, KAVENEGAR_OTP_TEMPLATE: 't' }).name).toBe('console');
    expect(() => createSmsSender({ SMS_PROVIDER: 'kavenegar', KAVENEGAR_API_KEY: undefined, KAVENEGAR_OTP_TEMPLATE: 't' })).toThrow(/KAVENEGAR_API_KEY/);
    expect(createSmsSender({ SMS_PROVIDER: 'kavenegar', KAVENEGAR_API_KEY: 'k', KAVENEGAR_OTP_TEMPLATE: 't' }).name).toBe('kavenegar');
  });
});
