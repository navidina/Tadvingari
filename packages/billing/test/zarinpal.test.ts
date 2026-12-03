import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createGateway, MockGateway, ZarinpalGateway, ZARINPAL_HOSTS } from '../src/index';

/*
 * Fake Zarinpal v4 server: validates the request shape like the real API and keeps state per
 * authority (amount, verified) so 100/101/-50/-51 behave as documented.
 */

const MERCHANT = '1344b5d4-0048-11e8-94db-005056a205be';

interface Call {
  path: string;
  body: Record<string, unknown>;
}

let server: Server;
let base: string;
let calls: Call[] = [];
let mode: 'normal' | 'html' | 'request-error' = 'normal';
const sessions = new Map<string, { amount: number; verified: boolean; paid: boolean }>();

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const body = req.method === 'POST' ? await readJson(req) : {};
    calls.push({ path: req.url ?? '', body });
    const send = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    if (mode === 'html') {
      res.writeHead(502, { 'content-type': 'text/html' });
      res.end('<html>bad gateway</html>');
      return;
    }
    if (body.merchant_id !== MERCHANT) return send(401, { data: [], errors: { code: -10, message: 'merchant invalid', validations: [] } });
    if (req.url === '/pg/v4/payment/request.json') {
      if (mode === 'request-error' || typeof body.amount !== 'number' || body.amount < 1000 || !body.callback_url || !body.description) {
        return send(400, { data: [], errors: { code: -9, message: 'validation error', validations: [{ amount: 'invalid' }] } });
      }
      const authority = `A${String(sessions.size + 1).padStart(35, '0')}`;
      sessions.set(authority, { amount: body.amount, verified: false, paid: true });
      return send(200, { data: { code: 100, message: 'Success', authority, fee_type: 'Merchant', fee: 0 }, errors: [] });
    }
    if (req.url === '/pg/v4/payment/verify.json') {
      const s = sessions.get(String(body.authority));
      if (!s) return send(400, { data: [], errors: { code: -54, message: 'invalid authority', validations: [] } });
      if (s.amount !== body.amount) return send(400, { data: [], errors: { code: -50, message: 'amount mismatch', validations: [] } });
      if (!s.paid) return send(400, { data: [], errors: { code: -51, message: 'not paid', validations: [] } });
      const code = s.verified ? 101 : 100;
      s.verified = true;
      return send(200, { data: { code, message: 'Verified', card_hash: 'ABC', card_pan: '502229******5995', ref_id: 201, fee_type: 'Merchant', fee: 0 }, errors: [] });
    }
    send(404, { data: [], errors: { code: -1, message: 'not found' } });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
});

beforeEach(() => {
  calls = [];
  mode = 'normal';
});

function gw(merchantId = MERCHANT) {
  return new ZarinpalGateway({ merchantId, baseUrl: base, timeoutMs: 2000 });
}

describe('ZarinpalGateway (v4 REST)', () => {
  it('requests a payment and builds the StartPay redirect', async () => {
    const r = await gw().request({ amountRial: 1_100_000, descriptionFa: 'خرید بستهٔ توکن', callbackUrl: 'https://api.example/cb', orderId: 'pay-1', mobile: '09121234567' });
    expect(r.authority).toMatch(/^A0+\d+$/);
    expect(r.redirectUrl).toBe(`${base}/pg/StartPay/${r.authority}`);
    expect(calls[0]).toEqual({
      path: '/pg/v4/payment/request.json',
      body: {
        merchant_id: MERCHANT,
        amount: 1_100_000,
        currency: 'IRR',
        description: 'خرید بستهٔ توکن',
        callback_url: 'https://api.example/cb',
        metadata: { order_id: 'pay-1', mobile: '09121234567' },
      },
    });
  });

  it('verifies with code 100, then 101 (already verified)', async () => {
    const g = gw();
    const r = await g.request({ amountRial: 50_000, descriptionFa: 'x', callbackUrl: 'https://cb', orderId: 'o' });
    const v1 = await g.verify({ authority: r.authority, amountRial: 50_000, callbackQuery: { Authority: r.authority, Status: 'OK' } });
    expect(v1).toMatchObject({ ok: true, code: 100, refId: '201', cardPanMasked: '502229******5995', alreadyVerified: false });
    const v2 = await g.verify({ authority: r.authority, amountRial: 50_000, callbackQuery: { Status: 'OK' } });
    expect(v2).toMatchObject({ ok: true, code: 101, alreadyVerified: true });
    expect(calls.filter((c) => c.path === '/pg/v4/payment/verify.json')[0]!.body).toEqual({ merchant_id: MERCHANT, amount: 50_000, authority: r.authority });
  });

  it('does not call verify when the user canceled (Status=NOK)', async () => {
    const v = await gw().verify({ authority: 'A1', amountRial: 1000, callbackQuery: { Status: 'NOK' } });
    expect(v).toMatchObject({ ok: false, code: 'NOK' });
    expect(calls).toHaveLength(0);
  });

  it('maps verify errors (-50 amount mismatch, -54 invalid authority) to failures with Persian messages', async () => {
    const g = gw();
    const r = await g.request({ amountRial: 50_000, descriptionFa: 'x', callbackUrl: 'https://cb', orderId: 'o' });
    const mismatch = await g.verify({ authority: r.authority, amountRial: 60_000 });
    expect(mismatch).toMatchObject({ ok: false, code: -50 });
    expect(mismatch.messageFa).toContain('مبلغ');
    expect(await g.verify({ authority: 'nope', amountRial: 1000 })).toMatchObject({ ok: false, code: -54 });
  });

  it('request errors become PAYMENT_FAILED; transport problems SERVICE_UNAVAILABLE', async () => {
    mode = 'request-error';
    await expect(gw().request({ amountRial: 5000, descriptionFa: 'x', callbackUrl: 'https://cb', orderId: 'o' })).rejects.toMatchObject({
      code: 'PAYMENT_FAILED',
      details: { gateway: 'zarinpal', code: -9 },
    });
    mode = 'normal';
    await expect(gw('00000000-0000-0000-0000-000000000000').request({ amountRial: 5000, descriptionFa: 'x', callbackUrl: 'https://cb', orderId: 'o' })).rejects.toMatchObject({
      code: 'PAYMENT_FAILED',
      details: { code: -10 },
    });
    mode = 'html';
    await expect(gw().request({ amountRial: 5000, descriptionFa: 'x', callbackUrl: 'https://cb', orderId: 'o' })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    const unreachable = new ZarinpalGateway({ merchantId: MERCHANT, baseUrl: 'http://127.0.0.1:1', timeoutMs: 500 });
    await expect(unreachable.verify({ authority: 'A', amountRial: 1000, callbackQuery: { Status: 'OK' } })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });

  it('switches hosts for sandbox/production', () => {
    expect(new ZarinpalGateway({ merchantId: MERCHANT, sandbox: true }).startPayUrl('A1')).toBe(`${ZARINPAL_HOSTS.sandbox}/pg/StartPay/A1`);
    expect(new ZarinpalGateway({ merchantId: MERCHANT }).startPayUrl('A1')).toBe(`${ZARINPAL_HOSTS.production}/pg/StartPay/A1`);
    expect(() => new ZarinpalGateway({ merchantId: '' })).toThrow();
  });
});

describe('createGateway', () => {
  const env = { PAYMENT_GATEWAY: 'mock' as const, ZARINPAL_MERCHANT_ID: undefined, ZARINPAL_SANDBOX: true, PUBLIC_BASE_URL: 'http://localhost:4000/' };
  it('builds mock by default and zarinpal when configured', () => {
    expect(createGateway(env)).toBeInstanceOf(MockGateway);
    expect(createGateway({ ...env, PAYMENT_GATEWAY: 'zarinpal', ZARINPAL_MERCHANT_ID: MERCHANT })).toBeInstanceOf(ZarinpalGateway);
    expect(() => createGateway({ ...env, PAYMENT_GATEWAY: 'zarinpal' })).toThrow(/ZARINPAL_MERCHANT_ID/);
  });

  it('refuses mock and sandbox payments in production unless explicitly allowed (staging)', () => {
    const prod = { ...env, NODE_ENV: 'production' as const };
    expect(() => createGateway(prod)).toThrow(/mock is not allowed in production/);
    expect(() => createGateway({ ...prod, PAYMENT_GATEWAY: 'zarinpal', ZARINPAL_MERCHANT_ID: MERCHANT })).toThrow(/SANDBOX/);
    expect(createGateway({ ...prod, PAYMENT_GATEWAY: 'zarinpal', ZARINPAL_MERCHANT_ID: MERCHANT, ZARINPAL_SANDBOX: false })).toBeInstanceOf(ZarinpalGateway);
    expect(createGateway({ ...prod, ALLOW_TEST_PAYMENTS: true })).toBeInstanceOf(MockGateway);
  });

  it('mock gateway redirects to the local pay page and verifies deterministically', async () => {
    const g = createGateway(env);
    const r = await g.request({ amountRial: 10_000, descriptionFa: 'x', callbackUrl: 'http://cb', orderId: 'o' });
    expect(r.redirectUrl).toBe(`http://localhost:4000/v1/payments/mock/pay?authority=${r.authority}`);
    const a = await g.verify({ authority: r.authority, amountRial: 10_000, callbackQuery: { Status: 'OK' } });
    const b = await g.verify({ authority: r.authority, amountRial: 10_000, callbackQuery: { Status: 'OK' } });
    expect(a).toMatchObject({ ok: true, code: 100 });
    expect(b).toMatchObject({ ok: true, code: 101, refId: a.refId });
    expect(await g.verify({ authority: r.authority, amountRial: 9_000 })).toMatchObject({ ok: false, code: -50 });
    expect(await g.verify({ authority: r.authority, amountRial: 10_000, callbackQuery: { Status: 'NOK' } })).toMatchObject({ ok: false, code: 'NOK' });
    await expect(g.request({ amountRial: 10, descriptionFa: 'x', callbackUrl: 'http://cb', orderId: 'o' })).rejects.toMatchObject({ code: 'PAYMENT_FAILED' });
  });
});
