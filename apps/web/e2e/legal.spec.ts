import { expect, test } from '@playwright/test';

/*
 * Legal and licence pages (static; run against the managed `next start`, PW_PORT or PW_BASE_URL).
 * The texts are the app's own copy of docs/legal (src/content/legal/generated.ts).
 */

const LEGAL = [
  { path: '/terms', title: 'شرایط' },
  { path: '/privacy', title: 'حریم خصوصی' },
  { path: '/content-policy', title: 'محتوا' },
];

for (const doc of LEGAL) {
  test(`${doc.path} renders the Persian draft with its ‹…› blanks visible`, async ({ page }) => {
    await page.goto(doc.path);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(doc.title);
    await expect(page.getByTestId('legal-draft-note')).toBeVisible();
    const blanks = page.locator('[data-testid="legal-doc"] mark[data-placeholder]');
    expect(await blanks.count()).toBeGreaterThan(0);
    await expect(blanks.first()).toHaveText(/^‹.*›$/);
    // Footer links to every legal page and the licences.
    const footer = page.locator('footer');
    for (const href of ['/terms', '/privacy', '/content-policy', '/licenses']) await expect(footer.locator(`a[href="${href}"]`)).toHaveCount(1);
  });
}

test('/licenses shows the HyperFrames Apache-2.0 notice, the font OFL texts and the GSAP note', async ({ page }) => {
  await page.goto('/licenses');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('مجوزهای متن‌باز');
  await expect(page.locator('#hyperframes')).toContainText('Apache');
  const apache = page.getByTestId('license-apache2');
  await apache.locator('summary').click();
  await expect(apache.locator('pre')).toContainText('TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION');
  await page.getByTestId('license-hyperframes-notice').locator('summary').click();
  await expect(page.getByTestId('license-hyperframes-notice').locator('pre')).toContainText('0.10.10');
  for (const pkg of ['vazirmatn', 'sahel-font', 'samim-font', 'shabnam-font']) await expect(page.getByTestId(`license-font-${pkg}`)).toBeAttached();
  await expect(page.locator('#gsap')).toContainText("Standard 'no charge' license");
  await page.locator('footer a[href="/terms"]').click();
  await expect(page).toHaveURL(/\/terms$/);
});
