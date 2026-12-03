import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { MockGateway } from '@tadvingari/billing';
import { schema } from '@tadvingari/db';
import { createTestApp, type TestApp } from './helpers';

/*
 * Deployment-config regressions: the shipped proxy trust setting must not let a client choose its
 * own req.ip, and the mock payment page must never "pay" in production.
 */

const compose = readFileSync(fileURLToPath(new URL('../../../deploy/docker-compose.yml', import.meta.url)), 'utf8');

const apps: TestApp[] = [];
afterAll(async () => {
  await Promise.all(apps.map((a) => a.close()));
});

describe('TRUST_PROXY (deploy/docker-compose.yml)', () => {
  it('a client-supplied X-Forwarded-For entry cannot become req.ip', async () => {
    const m = /^\s*TRUST_PROXY:\s*"?(?:\$\{TRUST_PROXY:-([^}]*)\}|([^"\n]*))"?\s*$/m.exec(compose);
    expect(m).not.toBeNull();
    const value = (m![1] ?? m![2])!.trim();
    const t = await createTestApp('trustproxy', {
      seed: false,
      env: { TRUST_PROXY: value },
      setup(app) {
        app.get('/test/ip', async (req) => ({ ip: req.ip }));
      },
    });
    apps.push(t);
    // nginx (socket peer 127.0.0.1) appends/sets the real client; the client prepends a spoofed hop.
    const appended = await t.app.inject({ url: '/test/ip', headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' } });
    expect(appended.json().ip).toBe('203.0.113.9');
    const overwritten = await t.app.inject({ url: '/test/ip', headers: { 'x-forwarded-for': '203.0.113.9' } });
    expect(overwritten.json().ip).toBe('203.0.113.9');
  });

  it('the shipped nginx snippet overwrites X-Forwarded-For instead of appending', () => {
    const nginx = readFileSync(fileURLToPath(new URL('../../../deploy/nginx/tadv-proxy.conf', import.meta.url)), 'utf8');
    expect(nginx).toMatch(/^proxy_set_header X-Forwarded-For \$remote_addr;$/m);
    expect(nginx).not.toMatch(/^proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for/m);
  });
});

describe('payments in production', () => {
  it('the compose stack does not default to the mock gateway or the sandbox', () => {
    expect(compose).not.toMatch(/PAYMENT_GATEWAY:\s*\$\{PAYMENT_GATEWAY:-mock\}/);
    expect(compose).not.toMatch(/ZARINPAL_SANDBOX:\s*\$\{ZARINPAL_SANDBOX:-true\}/);
  });

  it('the mock pay page is not served when NODE_ENV=production (even if a mock gateway is wired in)', async () => {
    const t = await createTestApp('mockpayprod', {
      seed: false,
      env: { NODE_ENV: 'production', JWT_SECRET: 'p'.repeat(48), PAYMENT_GATEWAY: 'zarinpal', ZARINPAL_SANDBOX: 'false', ZARINPAL_MERCHANT_ID: 'x'.repeat(36), TRUST_PROXY: 'loopback' },
      overrides: { payments: new MockGateway({ payPageUrl: 'http://localhost:4000/v1/payments/mock/pay' }) },
    });
    apps.push(t);
    const user = await t.createUser();
    const authority = 'MOCK0123456789ABCDEF0123456789ABCDEF';
    await t.db.insert(schema.payments).values({ userId: user.id, purpose: 'token_package', gateway: 'mock', amountRial: 100_000, authority });
    const res = await t.app.inject({ url: `/v1/payments/mock/pay?authority=${authority}&result=ok` });
    expect(res.statusCode).toBe(404);
    expect(res.headers.location).toBeUndefined();
  });
});
