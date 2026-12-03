import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/*
 * Full MVP journey against the real stack: API + worker (mock AI providers, real HyperFrames
 * render) + `next start`, each on a random port, with a fresh migrated + seeded database.
 *
 *   login (OTP) → upload an ffmpeg-generated video → automatic transcription → edit a caption word
 *   → pick a caption style → live preview plays and renders the captions → export 720p → render
 *   succeeds → the download is a valid MP4 (ffprobe).
 *
 * Needs a production build (`pnpm --filter @tadvingari/web build`), Postgres and Redis.
 * The web bundle calls NEXT_PUBLIC_API_URL (default http://localhost:4000); requests to it are
 * rewritten to the API port of this run. Screenshots go to docs/screenshots/editor-*.png.
 */

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, '..');
const repoRoot = path.resolve(webDir, '../..');
const apiDir = path.join(repoRoot, 'apps/api');
const workerDir = path.join(repoRoot, 'apps/worker');
const shotsDir = path.join(repoRoot, 'docs/screenshots');
const tsx = path.join(repoRoot, 'node_modules/.bin/tsx');
const nextBin = path.join(webDir, 'node_modules/.bin/next');
const BAKED_API = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const BROWSER_PATH = process.env.HYPERFRAMES_BROWSER_PATH ?? '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';
const EDITED_WORD = 'دوستان';

test.describe.configure({ mode: 'serial', timeout: 8 * 60_000 });

interface Stack {
  tmp: string;
  dbName: string;
  baseDbUrl: string;
  apiUrl: string;
  webUrl: string;
  procs: { name: string; proc: ChildProcess; log: string[] }[];
}
let stack: Stack | null = null;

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

function start(name: string, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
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

async function waitForHttp(url: string, proc: { name: string; proc: ChildProcess; log: string[] }, timeoutMs = 90_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (proc.proc.exitCode !== null) throw new Error(`${proc.name} exited (${proc.proc.exitCode}):\n${proc.log.join('').slice(-4000)}`);
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${proc.name} did not start in time:\n${proc.log.join('').slice(-4000)}`);
}

async function stopAll(s: Stack) {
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
}

/** Run TypeScript where the workspace packages resolve (API: @tadvingari/db; db: pg) and return stdout. */
async function runInApi(code: string, env: NodeJS.ProcessEnv = process.env, cwd = apiDir): Promise<string> {
  const wrapped = `(async () => {\n${code}\n})().catch((err) => { console.error(err); process.exit(1); });`;
  const { stdout } = await exec(tsx, ['--eval', wrapped], { cwd, env, timeout: 120_000 });
  return stdout.trim();
}

test.beforeAll(async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'tadv-e2e-editor-'));
  const baseDbUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://tadvingari:tadvingari@localhost:5432/tadvingari';
  const out = await runInApi(
    `const { createTestDatabase } = await import('@tadvingari/db/testing');
     const t = await createTestDatabase('e2e_editor', { seed: true });
     console.log(JSON.stringify({ url: t.url, name: t.name }));
     process.exit(0);`,
    { ...process.env, TEST_DATABASE_URL: baseDbUrl },
  );
  const db = JSON.parse(out.split('\n').pop()!) as { url: string; name: string };
  const [apiPort, webPort] = [await freePort(), await freePort()];
  const apiUrl = `http://127.0.0.1:${apiPort}`;
  const webUrl = `http://127.0.0.1:${webPort}`;
  stack = { tmp, dbName: db.name, baseDbUrl, apiUrl, webUrl, procs: [] };

  const env: NodeJS.ProcessEnv = {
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
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_DIR: path.join(tmp, 'storage'),
    RENDER_WORKDIR: path.join(tmp, 'renders'),
    QUEUE_PREFIX: `tadv-e2e-${path.basename(tmp)}`,
    WORKER_QUEUES: 'render,ai',
    HYPERFRAMES_BROWSER_PATH: BROWSER_PATH,
    HYPERFRAMES_NO_TELEMETRY: '1',
    HYPERFRAMES_NO_UPDATE_CHECK: '1',
    HYPERFRAMES_SKIP_SKILLS: '1',
  };
  const api = start('api', tsx, ['src/server.ts'], apiDir, env);
  stack.procs.push(api);
  const worker = start('worker', tsx, ['src/main.ts'], workerDir, env);
  stack.procs.push(worker);
  const web = start('web', nextBin, ['start', '--port', String(webPort), '--hostname', '127.0.0.1'], webDir, { ...process.env, NODE_ENV: 'production', PORT: String(webPort) });
  stack.procs.push(web);
  await waitForHttp(`${apiUrl}/healthz`, api);
  await waitForHttp(`${webUrl}/editor/new`, web);
  // Give the worker a moment to connect its queues.
  await new Promise((r) => setTimeout(r, 1500));
  if (worker.proc.exitCode !== null) throw new Error(`worker exited:\n${worker.log.join('').slice(-4000)}`);

  // 8 s, 360×640 (9:16) with a tone so the mock speech-to-text has audio to work with.
  await exec('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100',
    '-t', '8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    path.join(tmp, 'clip.mp4'),
  ]);
});

test.afterAll(async () => {
  if (!stack) return;
  const s = stack;
  stack = null;
  await stopAll(s);
  await runInApi(
    `const { dropDatabase } = await import('@tadvingari/db/testing');
     await dropDatabase(${JSON.stringify(s.baseDbUrl)}, ${JSON.stringify(s.dbName)});
     process.exit(0);`,
    process.env,
  ).catch((err: unknown) => console.warn('could not drop the e2e database', err));
  await rm(s.tmp, { recursive: true, force: true });
});

async function rewriteApi(context: BrowserContext) {
  const apiUrl = stack!.apiUrl;
  await context.route(`${BAKED_API}/**`, (route) => route.continue({ url: apiUrl + route.request().url().slice(BAKED_API.length) }));
}

async function login(page: Page, phone: string) {
  await page.goto(`${stack!.webUrl}/editor/new`);
  await page.waitForURL(/\/login\?next=/);
  await page.locator('#phone').fill(phone);
  await page.getByTestId('login-phone-step').getByRole('button', { name: 'دریافت کد تأیید' }).click();
  await expect(page.getByTestId('login-code-step')).toBeVisible();
  const res = await fetch(`${stack!.apiUrl}/v1/auth/dev/last-code?phone=${phone}`);
  expect(res.ok).toBeTruthy();
  const { code } = (await res.json()) as { code: string };
  await page.getByTestId('otp-0').fill(code);
  await page.waitForURL(/\/editor\/new$/);
}

async function shot(page: Page, name: string) {
  await mkdir(shotsDir, { recursive: true });
  await page.screenshot({ path: path.join(shotsDir, `editor-${name}.png`) });
}

test('upload → captions → edit → style → preview → export 720p → valid MP4', async ({ browser }) => {
  const s = stack!;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran', acceptDownloads: true });
  await rewriteApi(context);
  const page = await context.newPage();
  const phone = `0912${String(Date.now()).slice(-7)}`;
  await login(page, phone);

  // Upload page.
  await expect(page.getByTestId('editor-new')).toBeVisible();
  await shot(page, 'desktop-new');
  await page.getByTestId('new-video-upload-input').setInputFiles(path.join(s.tmp, 'clip.mp4'));
  await page.waitForURL(/\/editor\/[0-9a-f-]{36}$/, { timeout: 90_000 });
  const projectUrl = page.url();
  await expect(page.getByTestId('editor-shell')).toBeVisible();

  // Transcription: cost shown before running, then live progress.
  const run = page.getByTestId('transcribe-run');
  await expect(page.getByTestId('transcribe-cost')).toContainText(/توکن|رایگان/, { timeout: 30_000 });
  await expect(run).toBeEnabled({ timeout: 30_000 });
  await shot(page, 'desktop-transcribe');
  await run.click();
  const words = page.getByTestId('caption-word');
  await expect(words.first()).toBeVisible({ timeout: 150_000 });
  expect(await words.count()).toBeGreaterThan(2);

  // Edit one word (keeps its timing).
  await words.first().click();
  await expect(page.getByTestId('word-editor')).toBeVisible();
  await page.getByTestId('word-input').fill(EDITED_WORD);
  await page.getByTestId('word-save').click();
  await expect(words.first()).toHaveText(EDITED_WORD);
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 20_000 });
  await shot(page, 'desktop-captions');

  // Caption style.
  await page.getByTestId('nav-style').click();
  const style = page.getByTestId('caption-style-caption.bounce');
  await style.click();
  await expect(style).toHaveAttribute('aria-pressed', 'true');

  // The style's own params (captions.params): text colour and words per shot, then they reach
  // the composed preview (and the export below). Templates normalise colours to rgba().
  const capParams = page.getByTestId('caption-params');
  await expect(capParams).toBeVisible();
  await capParams.locator('#cap-textColor').fill('#ff0055');
  await capParams.locator('#cap-maxWords').fill('2');
  await expect(page.getByTestId('caption-params-reset')).toBeVisible();
  await expect
    .poll(async () => ((await page.getByTestId('preview-player').locator('iframe').contentFrame().locator('html').evaluate((h) => h.outerHTML).catch(() => '')) ?? '').includes('rgba(255, 0, 85, 1)'), { timeout: 20_000 })
    .toBe(true);

  // Live preview renders the edited captions and plays.
  const frame = page.getByTestId('preview-player').locator('iframe').contentFrame();
  await expect(frame.locator('#captions')).toContainText(EDITED_WORD, { timeout: 30_000 });
  const t0 = await page.getByTestId('player-time').textContent();
  await page.getByTestId('play-toggle').click();
  await expect(page.getByTestId('play-toggle')).toHaveAttribute('data-playing', 'true', { timeout: 15_000 });
  await expect.poll(async () => page.getByTestId('player-time').textContent(), { timeout: 10_000 }).not.toBe(t0);
  await page.waitForTimeout(600);
  await shot(page, 'desktop-style');
  await page.getByTestId('play-toggle').click();
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 20_000 });

  // Export 720p (free, watermark) and wait for the render.
  await page.getByTestId('open-export').click();
  const dialog = page.getByTestId('export-dialog');
  await page.getByTestId('export-quality-720p').click();
  await expect(page.getByTestId('export-quote')).toBeVisible({ timeout: 30_000 });
  await shot(page, 'desktop-export');
  await page.getByTestId('export-start').click();
  await expect(dialog.getByTestId('export-progress').or(dialog.getByTestId('export-done'))).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByTestId('export-done')).toBeVisible({ timeout: 6 * 60_000 });
  const link = dialog.getByTestId('export-download');
  await expect(link).toBeVisible({ timeout: 30_000 });
  await shot(page, 'desktop-export-done');
  const href = (await link.getAttribute('href'))!;
  const res = await fetch(href.startsWith(BAKED_API) ? s.apiUrl + href.slice(BAKED_API.length) : href);
  expect(res.ok).toBeTruthy();
  const file = path.join(s.tmp, 'export.mp4');
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name,duration:stream=codec_type,codec_name,width,height', '-of', 'json', file]);
  const probe = JSON.parse(stdout) as { format: { format_name: string; duration: string }; streams: { codec_type: string; codec_name: string; width?: number; height?: number }[] };
  expect(probe.format.format_name).toContain('mp4');
  expect(Number(probe.format.duration)).toBeGreaterThan(5);
  const video = probe.streams.find((x) => x.codec_type === 'video');
  expect(video?.codec_name).toBe('h264');
  expect(video?.height).toBe(1280);
  expect(video?.width).toBe(720);
  await dialog.getByRole('button', { name: 'بستن' }).click();
  await expect(dialog).toBeHidden();

  // Desktop: multi-track timeline docked under the stage.
  await page.getByTestId('toggle-timeline').click();
  await expect(page.getByTestId('timeline-dock')).toBeVisible();
  await page.waitForTimeout(500);
  await shot(page, 'desktop-timeline');

  // Motion-text template added at the playhead, edited with the generated params form.
  await page.getByTestId('nav-templates').click();
  await page.getByTestId('template-motion.title').click();
  const params = page.getByTestId('motion-params');
  await expect(params).toBeVisible();
  await expect(page.getByTestId('timeline-dock').locator('[data-clip-id]')).toHaveCount(2);
  await params.locator('input[type=text], input:not([type])').first().fill('تخفیف ویژهٔ نوروز');
  await expect(page.getByTestId('preview-player').locator('iframe').contentFrame().locator('body')).toContainText('تخفیف ویژهٔ نوروز', { timeout: 20_000 });
  await page.waitForTimeout(800);
  await shot(page, 'desktop-templates');

  // AI tools: the estimate is shown before running.
  await page.getByTestId('toggle-timeline').click();
  await page.getByTestId('nav-ai').click();
  await page.getByTestId('ai-tool-tts').getByRole('button').first().click();
  await page.getByTestId('tts-text').fill('سلام دوستان، به تدوین‌گر خوش آمدید.');
  await expect(page.getByTestId('tts-cost')).toContainText(/توکن|رایگان/, { timeout: 20_000 });
  // Voice picker fed by GET /v1/ai/voices: the provider default is preselected; pick another.
  const voice = page.getByTestId('tts-voice');
  await expect(voice).toBeEnabled({ timeout: 20_000 });
  await expect(voice.locator('option')).not.toHaveCount(0);
  await expect(voice.locator('option:checked')).toContainText('پیش‌فرض');
  const second = await voice.locator('option').nth(1).getAttribute('value');
  if (second) {
    await voice.selectOption(second);
    await expect(voice).toHaveValue(second);
  }
  await expect(page.getByTestId('tts-cost')).toContainText(/توکن|رایگان/, { timeout: 20_000 });
  await shot(page, 'desktop-ai');

  // Mobile layout (same session).
  const mobile = await context.newPage();
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.goto(projectUrl);
  await expect(mobile.getByTestId('editor-shell')).toBeVisible();
  await expect(mobile.getByTestId('toggle-timeline')).toHaveCount(0);
  await mobile.getByTestId('nav-captions').click();
  await expect(mobile.getByTestId('caption-word').first()).toBeVisible({ timeout: 30_000 });
  await expect(mobile.getByTestId('preview-player').locator('iframe').contentFrame().locator('#captions')).toContainText(EDITED_WORD, { timeout: 30_000 });
  await mobile.waitForTimeout(800);
  await shot(mobile, 'mobile-captions');
  await mobile.getByTestId('nav-style').click();
  await mobile.waitForTimeout(1200);
  await shot(mobile, 'mobile-style');
  await mobile.getByTestId('nav-templates').click();
  await mobile.waitForTimeout(1200);
  await shot(mobile, 'mobile-templates');
  await mobile.getByTestId('nav-timeline').click();
  await expect(mobile.getByTestId('editor-panel')).toHaveAttribute('data-panel', 'timeline');
  await mobile.waitForTimeout(500);
  await shot(mobile, 'mobile-timeline');
  await mobile.getByTestId('open-export').click();
  await expect(mobile.getByTestId('export-dialog')).toBeVisible();
  await mobile.waitForTimeout(500);
  await shot(mobile, 'mobile-export');

  await context.close();
});
