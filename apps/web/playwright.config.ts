import { defineConfig, devices } from '@playwright/test';

/*
 * Web E2E. Uses the preinstalled Chromium (no browser download). Start the app yourself or let
 * `webServer` run `next start` after `pnpm --filter @tadvingari/web build`.
 * PW_BASE_URL overrides the target; PW_PORT the port of the managed server.
 */
const port = Number(process.env.PW_PORT ?? 3100);
const baseURL = process.env.PW_BASE_URL ?? `http://localhost:${port}`;

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL,
    locale: 'fa-IR',
    timezoneId: 'Asia/Tehran',
    launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env.PW_BASE_URL
    ? undefined
    : {
        command: `pnpm exec next start --port ${port}`,
        url: baseURL,
        reuseExistingServer: true,
        timeout: 60_000,
        // Serve the (dev) playgrounds (e.g. /timeline-playground) from the production build under test.
        env: { TADV_ENABLE_DEV_PAGES: '1' },
      },
});
