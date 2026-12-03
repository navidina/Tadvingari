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
