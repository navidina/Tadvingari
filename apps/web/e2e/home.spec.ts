import { expect, test } from '@playwright/test';

test('home page is Persian RTL with the self-hosted Vazirmatn font', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fa');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('تدوین‌گر');
  const fontFamily = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(fontFamily.toLowerCase()).toContain('vazirmatn');
  // No third-party font/CDN requests (users are in Iran).
  const external = await page.evaluate(() =>
    performance.getEntriesByType('resource').map((e) => e.name).filter((u) => !u.startsWith(location.origin)),
  );
  expect(external).toEqual([]);
});

test('landing still works when the sample video and its poster are missing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/samples/hero.mp4', (route) => route.fulfill({ status: 404, body: '' }));
  await page.route('**/samples/hero.jpg', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('تدوین‌گر');
  await expect(page.getByTestId('hero-placeholder')).toBeVisible();
  await expect(page.getByTestId('hero-video')).toHaveCount(0);
  await expect(page.locator('#pricing')).toBeVisible();
  expect(errors).toEqual([]);
});

test('landing plays the committed sample video', async ({ page, request }) => {
  const res = await request.get('/samples/hero.mp4');
  expect(res.ok()).toBeTruthy();
  expect((await res.body()).byteLength).toBeLessThan(3 * 1024 * 1024);
  await page.goto('/');
  await expect(page.getByTestId('hero-video')).toBeVisible();
  await expect.poll(() => page.getByTestId('hero-video').evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(0);
});
