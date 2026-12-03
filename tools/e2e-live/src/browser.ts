import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { toPersianDigits } from '@tadvingari/shared';
import { sleep } from './client';
import type { Ctx } from './flow';

/*
 * Step H: the built web app in Chromium. The bundle calls NEXT_PUBLIC_API_URL (baked at build time,
 * default http://localhost:4000); those requests are rewritten to this run's API port.
 */

export const CHROMIUM_PATH = process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium';
const BAKED_API = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

async function otpFromLog(ctx: Ctx, phone: string, since: number): Promise<string> {
  const api = ctx.stack.procs.find((p) => p.name === 'api')!;
  const until = Date.now() + 15_000;
  while (Date.now() < until) {
    const m = [...api.tail().slice(since).matchAll(/\[sms:console\] OTP for (\S+): (\d{4,8})/g)].filter((x) => x[1]!.endsWith(phone.slice(-4)));
    if (m.length) return m.at(-1)![2]!;
    await sleep(200);
  }
  throw new Error('OTP not found in the API log');
}

export async function stepH(ctx: Ctx): Promise<void> {
  const r = ctx.report;
  const webUrl = ctx.stack.webUrl!;
  const browser = await chromium.launch({ executablePath: CHROMIUM_PATH, args: ['--autoplay-policy=no-user-gesture-required'] });
  const shots: string[] = [];
  const shot = async (page: Page, name: string) => {
    const f = path.join(ctx.out, `web-${name}.png`);
    await page.screenshot({ path: f });
    shots.push(f);
  };
  let context: BrowserContext | null = null;
  try {
    context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran' });
    const apiUrl = ctx.stack.apiUrl;
    await context.route(`${BAKED_API}/**`, (route) => route.continue({ url: apiUrl + route.request().url().slice(BAKED_API.length) }));
    const foreign: string[] = [];
    context.on('request', (req) => {
      const u = new URL(req.url());
      if (!['127.0.0.1', 'localhost'].includes(u.hostname) && !u.protocol.startsWith('data') && !u.protocol.startsWith('blob')) foreign.push(req.url());
    });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // --- login through the UI (OTP from the console SMS log)
    await page.goto(`${webUrl}/editor/${ctx.projectId}`);
    await page.waitForURL(/\/login\?next=/, { timeout: 30_000 });
    // Same phone as the API session (so the project is ours): respect the 60 s OTP resend cooldown.
    const since = Date.now() - ((ctx.extra.lastOtpAt as number | undefined) ?? 0);
    if (since < 62_000) await sleep(62_000 - since);
    await page.locator('#phone').fill(ctx.phone);
    const api = ctx.stack.procs.find((p) => p.name === 'api')!;
    const mark = api.tail().length;
    await page.getByTestId('login-phone-step').getByRole('button', { name: 'دریافت کد تأیید' }).click();
    await page.getByTestId('login-code-step').waitFor({ timeout: 20_000 });
    await shot(page, 'login-code');
    const code = await otpFromLog(ctx, ctx.phone, Math.max(0, mark - 2000));
    await page.getByTestId('otp-0').fill(code);
    await page.waitForURL(new RegExp(`/editor/${ctx.projectId}$`), { timeout: 30_000 });
    r.check(true, 'logged in through the web UI with the OTP from the API log');

    // --- editor: live HyperFrames preview with the Persian captions
    await page.getByTestId('editor-shell').waitFor({ timeout: 60_000 });
    const frame = page.getByTestId('preview-player').locator('iframe').contentFrame();
    await frame.locator('#captions').waitFor({ state: 'attached', timeout: 60_000 });
    const capText = (await frame.locator('#captions').textContent({ timeout: 30_000 })) ?? '';
    r.fact('preview captions text (start)', capText.replace(/\s+/g, ' ').slice(0, 80));
    r.check(capText.includes('سلام'), 'preview renders the edited Persian caption word «سلام»');
    const dir = await frame.locator('#captions').evaluate((el) => {
      const inner = el.querySelector('[dir]') ?? el;
      return getComputedStyle(inner as Element).direction;
    });
    r.check(dir === 'rtl', `captions laid out right-to-left (direction: ${dir})`);
    const faces = await frame.locator('body').evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.fonts).map((f) => `${f.family.replace(/["']/g, '')}/${f.weight}/${f.status}`);
    });
    r.fact('preview font faces', faces);
    const fontOk = faces.some((f) => f.startsWith('Vazirmatn/') && f.endsWith('/loaded'));
    r.check(fontOk, 'Vazirmatn web font loaded inside the preview');
    const t0 = await page.getByTestId('player-time').textContent();
    await page.getByTestId('play-toggle').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="play-toggle"]')?.getAttribute('data-playing') === 'true', undefined, { timeout: 15_000 });
    await sleep(2500);
    const t1 = await page.getByTestId('player-time').textContent();
    r.check(t0 !== t1, `preview plays (time ${t0} → ${t1})`);
    await shot(page, 'editor-playing');
    await page.getByTestId('play-toggle').click();
    const visibleCaption = await frame.locator('#captions').evaluate((el) => {
      const all = Array.from(el.querySelectorAll('*')) as HTMLElement[];
      return all
        .filter((e) => e.children.length === 0 && Number(getComputedStyle(e).opacity) > 0.5 && e.getBoundingClientRect().width > 0)
        .map((e) => e.textContent)
        .join(' ')
        .slice(0, 120);
    });
    r.fact('caption words visible at pause', visibleCaption);

    // --- timeline
    await page.getByTestId('toggle-timeline').click();
    await page.getByTestId('timeline-dock').waitFor({ timeout: 20_000 });
    const clips = await page.getByTestId('timeline-dock').locator('[data-clip-id]').count();
    r.check(clips >= 2, `timeline renders the clips (${clips}: video + motion title)`);
    await sleep(600);
    await shot(page, 'editor-timeline');

    // --- wallet page shows the balance
    const w = (await ctx.api.get('/v1/wallet')) as { balance: number; available: number };
    await page.goto(`${webUrl}/wallet`);
    const bal = page.getByTestId('wallet-balance');
    await bal.waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => /[0-9۰-۹]/.test(document.querySelector('[data-testid="wallet-balance"]')?.textContent ?? ''), undefined, { timeout: 20_000 });
    const text = ((await bal.textContent()) ?? '').replace(/[٬,\s]/g, '');
    r.fact('wallet page balance', text);
    r.check(text.includes(toPersianDigits(String(w.available))) || text.includes(toPersianDigits(String(w.balance))) || text.includes(String(w.balance)), `wallet page shows the balance (${w.balance} / available ${w.available})`);
    await sleep(500);
    await shot(page, 'wallet');

    // --- mobile editor
    const mobile = await context.newPage();
    await mobile.setViewportSize({ width: 390, height: 844 });
    await mobile.goto(`${webUrl}/editor/${ctx.projectId}`);
    await mobile.getByTestId('editor-shell').waitFor({ timeout: 60_000 });
    await mobile.getByTestId('nav-captions').click();
    await mobile.getByTestId('caption-word').first().waitFor({ timeout: 30_000 });
    await sleep(1200);
    await shot(mobile, 'editor-mobile-captions');

    r.fact('screenshots', shots.map((s) => path.basename(s)));
    r.soft(foreign.length === 0, `no requests to foreign hosts (${foreign.slice(0, 3).join(', ')})`);
    r.soft(consoleErrors.length === 0, `no uncaught page errors (${consoleErrors.slice(0, 3).join(' | ')})`);
    ctx.extra.webShots = shots;
  } catch (err) {
    for (const p of context?.pages() ?? []) await p.screenshot({ path: path.join(ctx.out, `web-error-${context!.pages().indexOf(p)}.png`) }).catch(() => undefined);
    throw err;
  } finally {
    await context?.close().catch(() => undefined);
    await browser.close();
  }
}
