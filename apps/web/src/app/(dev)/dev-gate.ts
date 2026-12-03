/**
 * Developer-only pages (playgrounds used by E2E tests and screenshots). They are served when
 * NODE_ENV !== 'production' or when the server runs with TADV_ENABLE_DEV_PAGES=1 (the Playwright
 * web server sets it). Evaluated per request, so a production build stays locked by default.
 */
export function devPagesEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' || process.env.TADV_ENABLE_DEV_PAGES === '1';
}
