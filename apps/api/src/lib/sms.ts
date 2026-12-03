import type { Env } from '@tadvingari/shared';
import { maskPhone } from '@tadvingari/shared';

/** Sends login OTPs by SMS. */
export interface SmsSender {
  readonly name: 'console' | 'kavenegar' | (string & {});
  sendOtp(phone: string, code: string): Promise<void>;
}

/** Dev/test sender: logs the code and remembers the last code per phone. */
export class ConsoleSmsSender implements SmsSender {
  readonly name = 'console' as const;
  readonly sent: { phone: string; code: string; at: Date }[] = [];

  constructor(private readonly log: (msg: string) => void = (m) => console.info(m)) {}

  async sendOtp(phone: string, code: string): Promise<void> {
    this.sent.push({ phone, code, at: new Date() });
    this.log(`[sms:console] OTP for ${maskPhone(phone)}: ${code}`);
  }

  lastCodeFor(phone: string): string | undefined {
    for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i]!.phone === phone) return this.sent[i]!.code;
    return undefined;
  }
}

/**
 * Kavenegar "Verify Lookup" API:
 *   GET https://api.kavenegar.com/v1/{API-KEY}/verify/lookup.json?receptor=&token=&template=
 * Response `{ return: { status: 200, message }, entries: [...] }`.
 */
export class KavenegarSmsSender implements SmsSender {
  readonly name = 'kavenegar' as const;

  constructor(
    private readonly apiKey: string,
    private readonly template: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly baseUrl = 'https://api.kavenegar.com',
  ) {}

  async sendOtp(phone: string, code: string): Promise<void> {
    const url = new URL(`${this.baseUrl}/v1/${encodeURIComponent(this.apiKey)}/verify/lookup.json`);
    url.searchParams.set('receptor', phone);
    url.searchParams.set('token', code);
    url.searchParams.set('template', this.template);
    const res = await this.fetchImpl(url, { method: 'GET', signal: AbortSignal.timeout(10_000) });
    let body: { return?: { status?: number; message?: string } } | undefined;
    try {
      body = (await res.json()) as typeof body;
    } catch {
      body = undefined;
    }
    const status = body?.return?.status ?? res.status;
    if (!res.ok || status !== 200) {
      throw new Error(`kavenegar send failed: HTTP ${res.status}, status ${status}: ${body?.return?.message ?? 'unknown'}`);
    }
  }
}

export function createSmsSender(env: Pick<Env, 'SMS_PROVIDER' | 'KAVENEGAR_API_KEY' | 'KAVENEGAR_OTP_TEMPLATE'>): SmsSender {
  if (env.SMS_PROVIDER === 'kavenegar') {
    if (!env.KAVENEGAR_API_KEY) throw new Error('KAVENEGAR_API_KEY is required when SMS_PROVIDER=kavenegar');
    return new KavenegarSmsSender(env.KAVENEGAR_API_KEY, env.KAVENEGAR_OTP_TEMPLATE);
  }
  return new ConsoleSmsSender();
}
