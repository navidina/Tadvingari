import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { ADMIN_PHONE, loginWithOtp, newContext, shotsDir, startAccountStack, stopAccountStack, uniquePhone, type AccountStack, type ViewportName } from './account-env';

/*
 * Dark theme review: the main pages in dark mode at phone and desktop sizes, saved to
 * docs/screenshots/dark-<page>-<viewport>.png, with
 *   - a text-contrast scan (text colour against the composited background behind it), and
 *   - the «خودکار» theme on a dark OS (prefers-color-scheme) matching the explicit dark theme.
 * Also checks that wide tables become stacked cards on phones.
 * Needs a production build, Postgres and Redis (same stack as account.spec.ts).
 */

test.describe.configure({ mode: 'serial', timeout: 4 * 60_000 });

let stack: AccountStack | null = null;
let userState: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;
let adminState: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;
let projectId: string | null = null;

test.beforeAll(async () => {
  test.setTimeout(4 * 60_000);
  stack = await startAccountStack();
});

test.afterAll(async () => {
  if (!stack) return;
  const s = stack;
  stack = null;
  await stopAccountStack(s);
});

async function darkContext(browser: Browser, s: AccountStack, view: ViewportName, mode: 'explicit' | 'system', state?: Awaited<ReturnType<BrowserContext['storageState']>>) {
  const context = await newContext(browser, s, view, state);
  // «تیره» chosen in the theme toggle, or nothing stored («خودکار») on a dark OS.
  await context.addInitScript((m) => {
    try {
      if (m === 'explicit') localStorage.setItem('tadv.theme', 'dark');
      else localStorage.removeItem('tadv.theme');
    } catch {
      // storage unavailable
    }
  }, mode);
  return context;
}

/** A page that reports `prefers-color-scheme: dark`. */
async function darkPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.emulateMedia({ colorScheme: 'dark' });
  return page;
}

async function darkShot(page: Page, name: string, view: ViewportName, fullPage = false) {
  await mkdir(shotsDir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.screenshot({ path: path.join(shotsDir, `dark-${name}-${view}.png`), fullPage, animations: 'disabled' });
}

interface LowContrast {
  text: string;
  ratio: number;
  color: string;
  bg: string;
  where: string;
}

/**
 * Visible text whose colour has less than `min` contrast with the background composited behind
 * it. Elements over images, gradients or video are skipped (their background is not a colour).
 */
async function lowContrast(page: Page, min = 3): Promise<LowContrast[]> {
  return page.evaluate((minRatio) => {
    type RGBA = [number, number, number, number];
    const ctx = document.createElement('canvas').getContext('2d')!;
    const parse = (c: string): RGBA => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = 'rgba(0,0,0,0)';
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      // The canvas resolves any CSS colour syntax (rgb, oklab, color-mix…); alpha comes from the pixel.
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
    };
    const over = (top: RGBA, under: RGBA): RGBA => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as RGBA;
    const lum = (c: RGBA) => {
      const [r, g, b] = [c[0], c[1], c[2]].map((v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const ratio = (a: RGBA, b: RGBA) => {
      const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (l1! + 0.05) / (l2! + 0.05);
    };
    const background = (el: Element): RGBA | null => {
      const layers: RGBA[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.backgroundImage !== 'none' || ['VIDEO', 'IMG', 'CANVAS', 'IFRAME', 'HYPERFRAMES-PLAYER'].includes(e.tagName)) return null;
        if (Number(cs.opacity) < 0.95) return null;
        const bg = parse(cs.backgroundColor);
        if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && bg[3] > 0) {
          layers.push(bg);
          if (bg[3] >= 1) break;
        }
      }
      let acc: RGBA = parse(getComputedStyle(document.body).backgroundColor);
      for (let i = layers.length - 1; i >= 0; i--) acc = over(layers[i]!, acc);
      return acc;
    };
    const out: { text: string; ratio: number; color: string; bg: string; where: string }[] = [];
    const seen = new Set<Element>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? '').trim();
      const el = n.parentElement;
      if (!text || !el || seen.has(el)) continue;
      seen.add(el);
      if (el.closest('[aria-hidden="true"], .sr-only, option, script, style, svg, [disabled], [aria-disabled="true"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight * 3) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility !== 'visible' || cs.display === 'none') continue;
      const bg = background(el);
      if (!bg) continue;
      const fg = over(parse(cs.color), bg);
      const k = ratio(fg, bg);
      if (k < minRatio) {
        const cls = typeof el.className === 'string' ? el.className.slice(0, 90) : '';
        out.push({ text: text.slice(0, 40), ratio: Math.round(k * 100) / 100, color: cs.color, bg: `rgb(${bg.slice(0, 3).map(Math.round).join(',')})`, where: `${el.tagName.toLowerCase()}.${cls}` });
      }
    }
    return out.slice(0, 15);
  }, min);
}

test('setup: a user with a purchase and a project, and an admin', async ({ browser }) => {
  const s = stack!;
  const context = await newContext(browser, s, 'desktop');
  const page = await context.newPage();
  await loginWithOtp(page, s, uniquePhone(31));
  await page.goto(`${s.webUrl}/wallet`);
  await page.getByTestId('buy-starter').click();
  await page.getByTestId('checkout-pay').click();
  await page.waitForURL(/\/v1\/payments\/mock\/pay\?/);
  await page.getByRole('link', { name: 'پرداخت موفق' }).click();
  await page.waitForURL(/\/billing\/result\?/);
  await expect(page.getByTestId('payment-result')).toHaveAttribute('data-status', 'paid');
  projectId = await page.evaluate(async (api) => {
    const t = JSON.parse(localStorage.getItem('tadv.auth') ?? '{}') as { accessToken?: string };
    const res = await fetch(`${api}/v1/projects`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.accessToken}` }, body: JSON.stringify({ title: 'پروژهٔ تیره', templateId: 'scene.nowruz-sale' }) });
    const body = (await res.json()) as { project?: { id: string } };
    return body.project?.id ?? null;
  }, process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000');
  userState = await context.storageState();
  await context.close();

  const admin = await newContext(browser, s, 'desktop');
  const adminPage = await admin.newPage();
  await loginWithOtp(adminPage, s, ADMIN_PHONE, '/admin');
  adminState = await admin.storageState();
  await admin.close();
});

const PUBLIC_PAGES = [
  { path: '/', name: 'landing' },
  { path: '/login', name: 'login' },
  { path: '/terms', name: 'terms' },
  { path: '/licenses', name: 'licenses' },
];
const USER_PAGES = [
  { path: '/dashboard', name: 'dashboard' },
  { path: '/templates', name: 'templates' },
  { path: '/wallet', name: 'wallet' },
  { path: '/billing', name: 'billing' },
  { path: '/billing/invoices', name: 'invoices' },
  { path: '/billing/result?status=canceled', name: 'payment-canceled' },
  { path: '/jobs', name: 'jobs' },
  { path: '/settings', name: 'settings' },
];
const ADMIN_PAGES = [
  { path: '/admin', name: 'admin-kpi' },
  { path: '/admin/users', name: 'admin-users' },
  { path: '/admin/pricing', name: 'admin-pricing' },
  { path: '/admin/jobs', name: 'admin-jobs' },
];

test('main pages in the dark theme: screenshots and readable text', async ({ browser }) => {
  test.setTimeout(8 * 60_000);
  const s = stack!;
  const problems: string[] = [];
  const groups = [
    { pages: PUBLIC_PAGES, state: undefined },
    { pages: USER_PAGES, state: userState! },
    { pages: ADMIN_PAGES, state: adminState! },
  ];
  for (const view of ['mobile', 'desktop'] as const) {
    for (const g of groups) {
      const context = await darkContext(browser, s, view, 'explicit', g.state);
      const page = await darkPage(context);
      for (const p of g.pages) {
        await page.goto(`${s.webUrl}${p.path}`);
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await expect(page.locator('h1').first()).toBeVisible();
        await page.waitForLoadState('networkidle').catch(() => undefined);
        await darkShot(page, p.name, view);
        for (const l of await lowContrast(page)) problems.push(`${p.path} @${view}: «${l.text}» ${l.ratio}:1 (${l.color} on ${l.bg}) ${l.where}`);
      }
      await context.close();
    }
  }
  if (projectId) {
    const context = await darkContext(browser, s, 'desktop', 'explicit', userState!);
    const page = await darkPage(context);
    await page.goto(`${s.webUrl}/editor/${projectId}`);
    await expect(page.getByRole('button', { name: 'خط زمان' })).toBeVisible({ timeout: 30_000 });
    if (!(await page.getByTestId('timeline').isVisible())) await page.getByRole('button', { name: 'خط زمان' }).click();
    await expect(page.getByTestId('timeline')).toBeVisible();
    await page.waitForTimeout(1500);
    await darkShot(page, 'editor', 'desktop');
    for (const l of await lowContrast(page)) problems.push(`/editor @desktop: «${l.text}» ${l.ratio}:1 (${l.color} on ${l.bg}) ${l.where}`);
    await context.close();
  }
  expect(problems, problems.join('\n')).toEqual([]);
});

test('«خودکار» on a dark OS looks like the explicit dark theme', async ({ browser }) => {
  const s = stack!;
  const read = async (mode: 'explicit' | 'system' | 'light') => {
    const context = mode === 'light' ? await newContext(browser, s, 'desktop', userState!) : await darkContext(browser, s, 'desktop', mode, userState!);
    const page = mode === 'light' ? await context.newPage() : await darkPage(context);
    await page.goto(`${s.webUrl}/billing/result?status=canceled`);
    await expect(page.getByTestId('payment-result')).toBeVisible();
    // A token (body background) and `dark:` utilities (the wallet chip's text and background).
    const chip = page.getByTestId('wallet-chip');
    await expect(chip).toBeVisible();
    const colors = {
      body: await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
      chip: await chip.evaluate((e) => `${getComputedStyle(e).color} / ${getComputedStyle(e).backgroundColor}`),
      theme: await page.locator('html').getAttribute('data-theme'),
    };
    await context.close();
    return colors;
  };
  const explicit = await read('explicit');
  const system = await read('system');
  const light = await read('light');
  expect(explicit.theme).toBe('dark');
  expect(system.theme).toBe(null);
  expect(system.body).toBe(explicit.body);
  expect(system.chip).toBe(explicit.chip);
  // …and the chip really is themed (before the fix, «خودکار» kept the light chip on a dark page).
  expect(light.chip).not.toBe(explicit.chip);
});

test('wide tables become stacked cards on phones', async ({ browser }) => {
  const s = stack!;
  for (const [state, paths] of [
    [userState!, ['/billing/invoices', '/wallet', '/billing']],
    // /admin/jobs has rows only once jobs ran (this stack runs no worker).
    [adminState!, ['/admin/users']],
  ] as const) {
    for (const view of ['mobile', 'desktop'] as const) {
      const context = await newContext(browser, s, view, state);
      const page = await context.newPage();
      for (const p of paths) {
        await page.goto(`${s.webUrl}${p}`);
        const row = page.locator('.table-stack tbody tr').first();
        await expect(row).toBeVisible();
        const layout = await row.evaluate((tr) => ({
          display: getComputedStyle(tr).display,
          labels: [...tr.querySelectorAll('td')].map((td) => td.getAttribute('data-label')),
          headVisible: getComputedStyle(tr.closest('table')!.tHead!).position !== 'absolute',
        }));
        if (view === 'mobile') {
          expect(layout.display, `${p} row on a phone`).toBe('block');
          expect(layout.labels.filter(Boolean).length, `${p} labels`).toBeGreaterThan(1);
          expect(layout.headVisible).toBe(false);
          await page.screenshot({ path: path.join(shotsDir, `stacked-${p.replace(/\//g, '-').slice(1)}-mobile.png`), animations: 'disabled' });
        } else {
          expect(layout.display, `${p} row on desktop`).toBe('table-row');
          expect(layout.headVisible).toBe(true);
        }
      }
      await context.close();
    }
  }
});
