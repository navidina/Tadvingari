import { expect, test, type BrowserContext } from '@playwright/test';
import { ADMIN_PHONE, expectNoHorizontalOverflow, loginWithOtp, newContext, parseFaNumber, shot, startAccountStack, stopAccountStack, uniquePhone, type AccountStack, type ViewportName } from './account-env';

/*
 * Account, money and admin journeys against the real API (fresh DB, mock gateway):
 *   landing + waitlist → OTP login → buy a token package through the mock gateway and see the
 *   balance grow → admin edits the token price with a live preview. Also captures the account
 *   pages at 390×844 and 1440×900 into docs/screenshots/account-*.png.
 * Needs a production build (`pnpm --filter @tadvingari/web build`), Postgres and Redis.
 */

test.describe.configure({ mode: 'serial', timeout: 3 * 60_000 });

let stack: AccountStack | null = null;
let userState: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;
let adminState: Awaited<ReturnType<BrowserContext['storageState']>> | null = null;
const VIEWS: ViewportName[] = ['mobile', 'desktop'];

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

test('landing page: hero, pricing, FAQ and waitlist with share link', async ({ browser }) => {
  const s = stack!;
  const og = await fetch(`${s.webUrl}/og.jpg`);
  expect(og.ok).toBeTruthy();
  expect(og.headers.get('content-type')).toContain('image/jpeg');
  for (const view of VIEWS) {
    const context = await newContext(browser, s, view);
    const page = await context.newPage();
    await page.goto(`${s.webUrl}/`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('تدوین‌گر');
    await expect(page.locator('head meta[property="og:title"]')).toHaveAttribute('content', /تدوین‌گر/);
    await expect(page.locator('#pricing')).toBeVisible();
    await expect(page.getByTestId('plan-pro')).toBeVisible();
    await expect(page.locator('#faq')).toBeVisible();
    await expectNoHorizontalOverflow(page, `landing at ${view}`);
    await shot(page, 'landing', view);
    if (view === 'desktop') await shot(page, 'landing-full', view, true);

    if (view === 'mobile') {
      const form = page.getByTestId('waitlist-form');
      await form.scrollIntoViewIfNeeded();
      await page.locator('#wl-phone').fill(uniquePhone(1));
      await page.locator('#wl-name').fill('سارا محمدی');
      await page.locator('#wl-role').selectOption('creator');
      await form.locator('button[type="submit"]').click();
      await expect(page.getByTestId('waitlist-success')).toBeVisible();
      await expect(page.getByTestId('waitlist-share-link')).toContainText('utm_source=waitlist_share');
      // The success card (long share link) must stay inside its container.
      const card = await page.getByTestId('waitlist-success').boundingBox();
      expect(card && card.x >= 0 && card.x + card.width <= 390).toBeTruthy();
      await page.getByTestId('waitlist-success').scrollIntoViewIfNeeded();
      await shot(page, 'waitlist-success', view);
    }
    await context.close();
  }
});

test('OTP login, then buy a token package through the mock gateway', async ({ browser }) => {
  const s = stack!;
  const context = await newContext(browser, s, 'desktop');
  const page = await context.newPage();

  // Login screens (phone step, code step) are captured on the way.
  await page.goto(`${s.webUrl}/login`);
  await expect(page.getByTestId('login-phone-step')).toBeVisible();
  await shot(page, 'login', 'desktop');
  const phone = uniquePhone(2);
  await loginWithOtp(page, s, phone);
  await expect(page).toHaveURL(/\/dashboard\?welcome=1$/);
  await expect(page.getByTestId('wallet-chip')).toBeVisible();
  await expect(page.getByTestId('usage-meters')).toBeVisible();

  // Wallet: starting balance, then buy the starter package (50 tokens).
  await page.goto(`${s.webUrl}/wallet`);
  const balance = page.getByTestId('wallet-balance');
  await expect(balance).not.toHaveText('…');
  const before = parseFaNumber((await balance.textContent()) ?? '');
  expect(Number.isFinite(before)).toBeTruthy();
  await page.getByTestId('buy-starter').click();
  const modal = page.getByTestId('checkout-modal');
  await expect(modal).toBeVisible();
  await expect(page.getByTestId('checkout-total')).toContainText('تومان');
  await shot(page, 'checkout', 'desktop');
  await page.getByTestId('checkout-pay').click();

  // Mock bank page → success → result page on the web app.
  await page.waitForURL(/\/v1\/payments\/mock\/pay\?/);
  await page.getByRole('link', { name: 'پرداخت موفق' }).click();
  await page.waitForURL(/\/billing\/result\?/);
  const result = page.getByTestId('payment-result');
  await expect(result).toHaveAttribute('data-status', 'paid');
  await expect(page.getByTestId('result-balance')).toBeVisible();
  await shot(page, 'payment-result', 'desktop');

  await page.goto(`${s.webUrl}/wallet`);
  await expect.poll(async () => parseFaNumber((await page.getByTestId('wallet-balance').textContent()) ?? '')).toBe(before + 50);
  await expect(page.getByTestId('wallet-tx').first()).toBeVisible();

  // The paid order produced an invoice.
  await page.goto(`${s.webUrl}/billing/invoices`);
  await expect(page.getByTestId('invoice-row').first()).toBeVisible();

  userState = await context.storageState();
  await context.close();
});

test('canceling at the bank shows the Persian cancel state and charges nothing', async ({ browser }) => {
  const s = stack!;
  expect(userState).toBeTruthy();
  for (const view of VIEWS) {
    const context = await newContext(browser, s, view, userState!);
    const page = await context.newPage();
    await page.goto(`${s.webUrl}/wallet`);
    const balance = page.getByTestId('wallet-balance');
    await expect(balance).not.toHaveText('…');
    const before = parseFaNumber((await balance.textContent()) ?? '');
    await page.getByTestId('buy-starter').click();
    await page.getByTestId('checkout-pay').click();
    await page.waitForURL(/\/v1\/payments\/mock\/pay\?/);
    await page.getByRole('link', { name: 'انصراف از پرداخت' }).click();
    await page.waitForURL(/\/billing\/result\?.*status=canceled/);
    const result = page.getByTestId('payment-result');
    await expect(result).toHaveAttribute('data-status', 'canceled');
    await expect(result.getByRole('heading', { level: 1 })).toHaveText('پرداخت لغو شد');
    await expect(result.getByRole('link', { name: 'تلاش دوباره' })).toHaveAttribute('href', '/wallet');
    await expect(page.getByTestId('result-balance')).toHaveCount(0);
    await expectNoHorizontalOverflow(page, `payment cancel at ${view}`);
    await shot(page, 'payment-canceled', view);
    await page.goto(`${s.webUrl}/wallet`);
    await expect.poll(async () => parseFaNumber((await page.getByTestId('wallet-balance').textContent()) ?? '')).toBe(before);
    await context.close();
  }

  // A callback the API could not verify lands on the error state with a reason.
  const context = await newContext(browser, s, 'mobile', userState!);
  const page = await context.newPage();
  await page.goto(`${s.apiUrl}/v1/payments/callback?Status=OK`);
  await page.waitForURL(/\/billing\/result\?.*status=error/);
  await expect(page.getByTestId('payment-result')).toHaveAttribute('data-status', 'error');
  await expect(page.getByTestId('result-detail')).toHaveText('پاسخ درگاه ناقص بود.');
  await shot(page, 'payment-error', 'mobile');
  await context.close();
});

test('admin edits the token price with a live Rial preview', async ({ browser }) => {
  const s = stack!;
  const context = await newContext(browser, s, 'desktop');
  const page = await context.newPage();
  await loginWithOtp(page, s, ADMIN_PHONE, '/admin/pricing');
  await expect(page.getByTestId('pricing-preview')).toBeVisible();

  // 0.01 USD × 1,200,000 × 1.15 × 2.5 = 34,500 Rial per token.
  await page.locator('#price-token_cost_usd').fill('0.01');
  await page.locator('#price-fx_buffer').fill('0.15');
  await page.locator('#price-margin').fill('2.5');
  await page.locator('#price-fx_rate_rial_per_usd').fill('۱٬۲۰۰٬۰۰۰');
  await expect(page.getByTestId('pricing-preview-price')).toContainText('۳۴٬۵۰۰');
  await shot(page, 'admin-pricing-draft', 'desktop');
  await page.getByTestId('pricing-save').click();
  await page.getByTestId('confirm-dialog').getByRole('button', { name: 'اعمال' }).click();
  await expect(page.getByTestId('pricing-history-row').first()).toBeVisible();

  await expect
    .poll(async () => {
      const res = await fetch(`${s.apiUrl}/v1/billing/pricing`);
      return ((await res.json()) as { pricePerTokenRial: number }).pricePerTokenRial;
    })
    .toBe(34_500);

  adminState = await context.storageState();
  await context.close();
});

const USER_PAGES: { path: string; name: string; ready: string }[] = [
  { path: '/dashboard', name: 'dashboard', ready: 'usage-meters' },
  { path: '/templates', name: 'templates', ready: 'template-card' },
  { path: '/wallet', name: 'wallet', ready: 'wallet-balance' },
  { path: '/billing', name: 'billing', ready: 'current-plan' },
  { path: '/billing/invoices', name: 'invoices', ready: 'invoice-row' },
  { path: '/jobs', name: 'jobs', ready: '' },
  { path: '/team', name: 'team', ready: '' },
  { path: '/brand', name: 'brand', ready: '' },
  { path: '/developers', name: 'developers', ready: '' },
  { path: '/marketplace', name: 'marketplace', ready: '' },
  { path: '/referrals', name: 'referrals', ready: 'referral-code' },
  { path: '/settings', name: 'settings', ready: '' },
];

const ADMIN_PAGES: { path: string; name: string; ready: string }[] = [
  { path: '/admin', name: 'admin-kpi', ready: 'admin-kpis' },
  { path: '/admin/pricing', name: 'admin-pricing', ready: 'pricing-preview' },
  { path: '/admin/users', name: 'admin-users', ready: 'admin-user-row' },
  { path: '/admin/reports', name: 'admin-reports', ready: '' },
  { path: '/admin/marketplace', name: 'admin-marketplace', ready: '' },
  { path: '/admin/jobs', name: 'admin-jobs', ready: '' },
];

test('account and admin pages render at phone and desktop sizes', async ({ browser }) => {
  test.setTimeout(6 * 60_000);
  const s = stack!;
  expect(userState && adminState).toBeTruthy();
  for (const [pages, state] of [
    [USER_PAGES, userState!],
    [ADMIN_PAGES, adminState!],
  ] as const) {
    for (const view of VIEWS) {
      const context = await newContext(browser, s, view, state);
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
      for (const p of pages) {
        await page.goto(`${s.webUrl}${p.path}`);
        await expect(page.locator('main h1').first()).toBeVisible();
        if (p.ready) await expect(page.getByTestId(p.ready).first()).toBeVisible();
        await expectNoHorizontalOverflow(page, `${p.path} at ${view}`);
        await shot(page, p.name, view);
      }
      if (pages === USER_PAGES) {
        await page.goto(`${s.webUrl}/billing/invoices`);
        await page.getByTestId('invoice-row').first().getByRole('link').first().click();
        await expect(page.getByTestId('invoice')).toBeVisible();
        await expect(page.getByTestId('invoice-total')).toContainText(/[۰-۹]/);
        await shot(page, 'invoice', view);
      }
      expect(errors).toEqual([]);
      await context.close();
    }
  }
});
