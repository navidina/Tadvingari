import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

/*
 * Stack for the account/billing/admin E2E: a fresh migrated + seeded database, the real API
 * (mock payment gateway, console SMS) and `next start`, each on a random port. The web bundle calls
 * NEXT_PUBLIC_API_URL (baked at build time, default http://localhost:4000); browser requests to it
 * are rewritten to this run's API port.
 */

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
export const webDir = path.resolve(here, '..');
const repoRoot = path.resolve(webDir, '../..');
const apiDir = path.join(repoRoot, 'apps/api');
const dbDir = path.join(repoRoot, 'packages/db');
export const shotsDir = path.join(repoRoot, 'docs/screenshots');
const tsx = path.join(repoRoot, 'node_modules/.bin/tsx');
const nextBin = path.join(webDir, 'node_modules/.bin/next');
const BAKED_API = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

export const ADMIN_PHONE = '09120000000';
export const VIEWPORTS = {
  mobile: { width: 390, height: 844 },
  desktop: { width: 1440, height: 900 },
} as const;
export type ViewportName = keyof typeof VIEWPORTS;

interface Proc {
  name: string;
  proc: ChildProcess;
  log: string[];
}

export interface AccountStack {
  dbName: string;
  baseDbUrl: string;
  apiUrl: string;
  webUrl: string;
  procs: Proc[];
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

function start(name: string, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Proc {
  const log: string[] = [];
  const proc = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const keep = (b: Buffer) => {
    log.push(b.toString());
    if (log.length > 400) log.splice(0, log.length - 400);
  };
  proc.stdout?.on('data', keep);
  proc.stderr?.on('data', keep);
  return { name, proc, log };
}

async function waitForHttp(url: string, p: Proc, timeoutMs = 90_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (p.proc.exitCode !== null) throw new Error(`${p.name} exited (${p.proc.exitCode}):\n${p.log.join('').slice(-4000)}`);
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${p.name} did not start in time:\n${p.log.join('').slice(-4000)}`);
}

async function runTs(code: string, cwd: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const wrapped = `(async () => {\n${code}\n})().catch((err) => { console.error(err); process.exit(1); });`;
  const { stdout } = await exec(tsx, ['--eval', wrapped], { cwd, env, timeout: 120_000 });
  return stdout.trim();
}

export async function startAccountStack(): Promise<AccountStack> {
  const baseDbUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://tadvingari:tadvingari@localhost:5432/tadvingari';
  const out = await runTs(
    `const { createTestDatabase } = await import('@tadvingari/db/testing');
     const t = await createTestDatabase('e2e_account', { seed: true });
     console.log(JSON.stringify({ url: t.url, name: t.name }));
     process.exit(0);`,
    apiDir,
    { ...process.env, TEST_DATABASE_URL: baseDbUrl },
  );
  const db = JSON.parse(out.split('\n').pop()!) as { url: string; name: string };
  const [apiPort, webPort] = [await freePort(), await freePort()];
  const apiUrl = `http://127.0.0.1:${apiPort}`;
  const webUrl = `http://127.0.0.1:${webPort}`;
  const stack: AccountStack = { dbName: db.name, baseDbUrl, apiUrl, webUrl, procs: [] };
  try {
    const api = start('api', tsx, ['src/server.ts'], apiDir, {
      ...process.env,
      NODE_ENV: 'development',
      LOG_LEVEL: 'warn',
      DATABASE_URL: db.url,
      REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
      API_HOST: '127.0.0.1',
      API_PORT: String(apiPort),
      PUBLIC_BASE_URL: apiUrl,
      WEB_BASE_URL: webUrl,
      CORS_ORIGINS: webUrl,
      PAYMENT_GATEWAY: 'mock',
      PAYMENT_CALLBACK_URL: `${apiUrl}/v1/payments/callback`,
      SMS_PROVIDER: 'console',
      QUEUE_PREFIX: `tadv-e2e-account-${apiPort}`,
    });
    stack.procs.push(api);
    const web = start('web', nextBin, ['start', '--port', String(webPort), '--hostname', '127.0.0.1'], webDir, { ...process.env, NODE_ENV: 'production', PORT: String(webPort) });
    stack.procs.push(web);
    await waitForHttp(`${apiUrl}/healthz`, api);
    await waitForHttp(`${webUrl}/`, web);
  } catch (err) {
    await stopAccountStack(stack);
    throw err;
  }
  return stack;
}

export async function stopAccountStack(s: AccountStack): Promise<void> {
  for (const p of s.procs) {
    if (p.proc.exitCode !== null || !p.proc.pid) continue;
    try {
      process.kill(-p.proc.pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
  const deadline = Date.now() + 15_000;
  for (const p of s.procs) {
    while (p.proc.exitCode === null && p.proc.signalCode === null && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    if (p.proc.exitCode === null && p.proc.signalCode === null && p.proc.pid) {
      try {
        process.kill(-p.proc.pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  }
  await runTs(
    `const { default: pg } = await import('pg');
     const u = new URL(${JSON.stringify(s.baseDbUrl)}); u.pathname = '/postgres';
     const c = new pg.Client({ connectionString: u.toString() }); await c.connect();
     await c.query('DROP DATABASE IF EXISTS "${s.dbName}" WITH (FORCE)'); await c.end();`,
    dbDir,
  ).catch((err: unknown) => console.warn('could not drop the e2e database', err));
}

/** New browser context at a named viewport whose API calls go to this run's API. */
export async function newContext(browser: Browser, s: AccountStack, viewport: ViewportName, storageState?: Awaited<ReturnType<BrowserContext['storageState']>>): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: VIEWPORTS[viewport],
    ...(viewport === 'mobile' ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
    locale: 'fa-IR',
    timezoneId: 'Asia/Tehran',
    ...(storageState ? { storageState } : {}),
  });
  await context.route(`${BAKED_API}/**`, (route) => route.continue({ url: s.apiUrl + route.request().url().slice(BAKED_API.length) }));
  return context;
}

/** A phone number unique to this run (09 + 9 digits). */
export function uniquePhone(seed: number): string {
  return `0919${String(Date.now() + seed).slice(-7)}`;
}

export async function lastOtp(s: AccountStack, phone: string): Promise<string> {
  const res = await fetch(`${s.apiUrl}/v1/auth/dev/last-code?phone=${phone}`);
  expect(res.ok).toBeTruthy();
  return ((await res.json()) as { code: string }).code;
}

/** Phone + OTP login through the UI; resolves on the post-login page. */
export async function loginWithOtp(page: Page, s: AccountStack, phone: string, next = '/dashboard'): Promise<void> {
  await page.goto(`${s.webUrl}/login?next=${encodeURIComponent(next)}`);
  await page.locator('#phone').fill(phone);
  await page.getByTestId('login-phone-step').getByRole('button', { name: 'دریافت کد تأیید' }).click();
  await expect(page.getByTestId('login-code-step')).toBeVisible();
  const code = await lastOtp(s, phone);
  await page.getByTestId('otp-0').fill(code);
  await page.waitForURL((url) => url.pathname === next.split('?')[0]);
}

/** Persian/Arabic digits and separators → number (e.g. «۱۲٬۵۰۰» → 12500). */
export function parseFaNumber(text: string): number {
  const ascii = text
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[٬,\s]/g, '')
    .replace('٫', '.');
  const m = /-?\d+(\.\d+)?/.exec(ascii);
  return m ? Number(m[0]) : Number.NaN;
}

/** Screenshot into docs/screenshots/account-<name>-<viewport>.png after fonts/images settle. */
export async function shot(page: Page, name: string, viewport: ViewportName, fullPage = false): Promise<void> {
  await mkdir(shotsDir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.screenshot({ path: path.join(shotsDir, `account-${name}-${viewport}.png`), fullPage, animations: 'disabled' });
}

/**
 * Asserts the page has no horizontal scroll. On failure names the innermost offending elements
 * outside any scroll container (with isMobile the layout viewport widens instead of scrolling, so
 * the scroll width delta is what is measured).
 */
export async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const clipped = (el: Element) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true;
      return false;
    };
    const wide = (el: Element) => el.scrollWidth > width + 1 && getComputedStyle(el).overflowX === 'visible' && !clipped(el);
    const culprits = [...document.querySelectorAll('body *')]
      .filter((el) => wide(el) && ![...el.children].some(wide))
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 80)}`);
    return { by: document.documentElement.scrollWidth - width, culprits };
  });
  expect(overflow.by, `${label} overflows horizontally: ${overflow.culprits.join(' | ')}`).toBeLessThanOrEqual(1);
}
