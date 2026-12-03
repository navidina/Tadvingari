import { spawn, type ChildProcess } from 'node:child_process';
import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';

/*
 * The live stack: a fresh migrated + seeded database (createTestDatabase), Redis (shared server,
 * unique queue prefix), local-disk storage in a temp dir, mock providers, then apps/api,
 * apps/worker and the built apps/web (`next start`) as child processes on random ports.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '../../..');
const tsxBin = path.join(repoRoot, 'node_modules/.bin/tsx');
const webDir = path.join(repoRoot, 'apps/web');
const nextBin = path.join(webDir, 'node_modules/.bin/next');

export const BROWSER_PATH =
  process.env.HYPERFRAMES_BROWSER_PATH ?? '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';

export interface Proc {
  name: string;
  proc: ChildProcess;
  logFile: string;
  /** Last ~200 KB of output (for error messages and log scraping). */
  tail: () => string;
}

export interface Stack {
  tmp: string;
  db: TestDatabase;
  apiUrl: string;
  webUrl: string | null;
  env: NodeJS.ProcessEnv;
  procs: Proc[];
  stop(): Promise<void>;
}

export function freePort(): Promise<number> {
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

function startProc(name: string, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, logDir: string): Proc {
  const logFile = path.join(logDir, `${name}.log`);
  const out: WriteStream = createWriteStream(logFile);
  let buf = '';
  const proc = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const keep = (b: Buffer) => {
    out.write(b);
    buf += b.toString();
    if (buf.length > 400_000) buf = buf.slice(-200_000);
  };
  proc.stdout?.on('data', keep);
  proc.stderr?.on('data', keep);
  proc.on('exit', () => out.end());
  return { name, proc, logFile, tail: () => buf };
}

export async function waitForHttp(url: string, p: Proc, timeoutMs = 120_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (p.proc.exitCode !== null) throw new Error(`${p.name} exited (${p.proc.exitCode}):\n${p.tail().slice(-4000)}`);
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${p.name} did not answer ${url} in time:\n${p.tail().slice(-4000)}`);
}

async function stopProcs(procs: Proc[]): Promise<void> {
  for (const p of procs) {
    if (p.proc.exitCode !== null || p.proc.signalCode !== null || !p.proc.pid) continue;
    try {
      process.kill(-p.proc.pid, 'SIGTERM');
    } catch {
      // already gone
    }
  }
  const deadline = Date.now() + 20_000;
  for (const p of procs) {
    while (p.proc.exitCode === null && p.proc.signalCode === null && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    if (p.proc.pid) {
      // Kill the whole group (tsx → node, next → workers, hyperframes → chrome) even if the leader exited.
      try {
        process.kill(-p.proc.pid, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  }
}

export interface StartStackOptions {
  /** Start `next start` for the browser step (needs `pnpm --filter @tadvingari/web build`). */
  web: boolean;
  /** Where process logs go. */
  logDir: string;
  /** Extra env for api + worker. */
  extraEnv?: NodeJS.ProcessEnv;
}

export async function startStack(opts: StartStackOptions): Promise<Stack> {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'tadv-e2e-live-'));
  await mkdir(opts.logDir, { recursive: true });
  const db = await createTestDatabase('e2e_live', { seed: true });
  const procs: Proc[] = [];
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await stopProcs(procs);
    await db.drop().catch((err: unknown) => console.warn('could not drop the e2e database', err));
    await rm(tmp, { recursive: true, force: true });
  };
  try {
    const [apiPort, webPort] = [await freePort(), await freePort()];
    const apiUrl = `http://127.0.0.1:${apiPort}`;
    const webUrl = opts.web ? `http://127.0.0.1:${webPort}` : null;
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
      DATABASE_URL: db.url,
      REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
      API_HOST: '127.0.0.1',
      API_PORT: String(apiPort),
      PUBLIC_BASE_URL: apiUrl,
      WEB_BASE_URL: webUrl ?? 'http://127.0.0.1:9',
      CORS_ORIGINS: webUrl ?? 'http://127.0.0.1:9',
      PAYMENT_CALLBACK_URL: `${apiUrl}/v1/payments/callback`,
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_DIR: path.join(tmp, 'storage'),
      RENDER_WORKDIR: path.join(tmp, 'renders'),
      QUEUE_PREFIX: `tadv-e2e-${path.basename(tmp)}`,
      WORKER_QUEUES: 'render,ai',
      RENDER_CONCURRENCY: '1',
      AI_CONCURRENCY: '2',
      // The product page, its images and the webhook receiver are fixtures on 127.0.0.1.
      ALLOW_PRIVATE_FETCH: 'true',
      SMS_PROVIDER: 'console',
      PAYMENT_GATEWAY: 'mock',
      STT_PROVIDER: 'mock',
      LLM_PROVIDER: 'mock',
      TTS_PROVIDER: 'mock',
      TRANSLATION_PROVIDER: 'mock',
      IMAGE_PROVIDER: 'mock',
      VIDEO_PROVIDER: 'mock',
      BG_REMOVAL_PROVIDER: 'mock',
      HYPERFRAMES_BROWSER_PATH: BROWSER_PATH,
      HYPERFRAMES_NO_TELEMETRY: '1',
      HYPERFRAMES_NO_UPDATE_CHECK: '1',
      HYPERFRAMES_SKIP_SKILLS: '1',
      ...opts.extraEnv,
    };
    const api = startProc('api', tsxBin, ['src/server.ts'], path.join(repoRoot, 'apps/api'), env, opts.logDir);
    procs.push(api);
    const worker = startProc('worker', tsxBin, ['src/main.ts'], path.join(repoRoot, 'apps/worker'), env, opts.logDir);
    procs.push(worker);
    let web: Proc | null = null;
    if (webUrl) {
      web = startProc(
        'web',
        nextBin,
        ['start', '--port', String(webPort), '--hostname', '127.0.0.1'],
        webDir,
        { ...process.env, NODE_ENV: 'production', PORT: String(webPort), NEXT_TELEMETRY_DISABLED: '1' },
        opts.logDir,
      );
      procs.push(web);
    }
    await waitForHttp(`${apiUrl}/healthz`, api);
    if (web && webUrl) await waitForHttp(`${webUrl}/login`, web);
    // The worker logs "worker started" once its queues are connected.
    const until = Date.now() + 60_000;
    while (!worker.tail().includes('worker started')) {
      if (worker.proc.exitCode !== null) throw new Error(`worker exited:\n${worker.tail().slice(-4000)}`);
      if (Date.now() > until) throw new Error(`worker did not start:\n${worker.tail().slice(-4000)}`);
      await new Promise((r) => setTimeout(r, 300));
    }
    return { tmp, db, apiUrl, webUrl, env, procs, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}
