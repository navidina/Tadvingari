import { existsSync } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { aspectSize, type Env } from '@tadvingari/shared';
import { run } from './exec';
import { probe } from './ffmpeg';
import type { HyperFramesRendererOptions, RenderOptions, RenderProgress, RenderResult, Renderer } from './types';

const require = createRequire(import.meta.url);

/** Path of the bundled `hyperframes` CLI entry (node script). */
export function defaultHyperframesCli(): string {
  return join(dirname(require.resolve('hyperframes/package.json')), 'bin', 'hyperframes.mjs');
}

export type RenderErrorCode = 'RENDER_FAILED' | 'RENDER_TIMEOUT' | 'RENDER_CANCELED' | 'RENDER_INVALID_PROJECT' | 'RENDER_OUTPUT_INVALID';

const MESSAGES_FA: Record<RenderErrorCode, string> = {
  RENDER_FAILED: 'ساخت ویدیو با خطا روبه‌رو شد؛ لطفاً دوباره تلاش کنید.',
  RENDER_TIMEOUT: 'ساخت ویدیو بیش از حد طول کشید و متوقف شد.',
  RENDER_CANCELED: 'ساخت ویدیو لغو شد.',
  RENDER_INVALID_PROJECT: 'پروژه برای ساخت ویدیو کامل نیست.',
  RENDER_OUTPUT_INVALID: 'فایل ویدیوی ساخته‌شده معتبر نیست.',
};

/** A failed render with a stable code, a Persian message and the tail of the CLI output. */
export class RenderError extends Error {
  readonly messageFa: string;
  /** Whether retrying the same render may succeed (timeouts and crashes yes, cancel/invalid no). */
  readonly retryable: boolean;

  constructor(
    readonly code: RenderErrorCode,
    message: string,
    readonly details: { exitCode?: number | null; signal?: string | null; logTail?: string; durationMs?: number } = {},
  ) {
    super(message);
    this.name = 'RenderError';
    this.messageFa = MESSAGES_FA[code];
    this.retryable = code === 'RENDER_FAILED' || code === 'RENDER_TIMEOUT';
  }
}

const PROGRESS_PREFIX = '@hf-progress ';

/** Parse one stdout line of the CLI; returns progress for `@hf-progress {json}` lines, else null. */
export function parseHfProgressLine(line: string): RenderProgress | null {
  const at = line.indexOf(PROGRESS_PREFIX);
  if (at < 0) return null;
  let data: unknown;
  try {
    data = JSON.parse(line.slice(at + PROGRESS_PREFIX.length).trim());
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const pct = typeof d.pct === 'number' ? d.pct : typeof d.progress === 'number' ? d.progress : null;
  if (pct === null || !Number.isFinite(pct)) return null;
  const out: RenderProgress = { progress: Math.max(0, Math.min(100, pct)) };
  const stage = typeof d.code === 'string' ? d.code : typeof d.stage === 'string' ? d.stage : undefined;
  if (stage) out.stage = stage;
  if ((stage === 'capture' || stage === 'encode') && typeof d.done === 'number' && typeof d.total === 'number') {
    out.frame = d.done;
    out.totalFrames = d.total;
  }
  return out;
}

/** Lines of CLI output that are noise in error reports (progress bars, promo lines). */
function isNoise(line: string): boolean {
  return line.startsWith(PROGRESS_PREFIX) || /[█░]/.test(line) || /hyperframes\.studio/.test(line);
}

/** Renderer backed by the HyperFrames CLI (`hyperframes render -o out.mp4`), parsing `@hf-progress` lines. */
export class HyperFramesRenderer implements Renderer {
  readonly name = 'hyperframes';

  constructor(readonly options: HyperFramesRendererOptions = {}) {}

  /** Environment of the CLI child process (offline: telemetry, update checks, skills off). */
  childEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...this.options.env,
      HYPERFRAMES_NO_TELEMETRY: '1',
      HYPERFRAMES_NO_UPDATE_CHECK: '1',
      HYPERFRAMES_SKIP_SKILLS: '1',
      DO_NOT_TRACK: '1',
      NO_COLOR: '1',
      FORCE_COLOR: '0',
      CI: '1',
    };
    if (this.options.browserPath) env.HYPERFRAMES_BROWSER_PATH = this.options.browserPath;
    if (this.options.parallel ?? true) env.HYPERFRAMES_RENDER_LOCK = 'off';
    return env;
  }

  /** CLI arguments for one render (exposed for tests/logging). */
  cliArgs(opts: RenderOptions): string[] {
    const args = ['render', '-o', resolve(opts.outFile), '--fps', String(opts.fps ?? 30), '--quality', opts.encoder ?? 'looks'];
    const workers = this.options.workers ?? 'auto';
    args.push('--workers', String(workers));
    return args;
  }

  async render(projectDir: string, opts: RenderOptions): Promise<RenderResult> {
    const dir = resolve(projectDir);
    if (!existsSync(join(dir, 'index.html'))) {
      throw new RenderError('RENDER_INVALID_PROJECT', `no index.html in ${dir}`);
    }
    if (opts.signal?.aborted) throw new RenderError('RENDER_CANCELED', 'render canceled before start');
    const outFile = resolve(opts.outFile);
    await mkdir(dirname(outFile), { recursive: true });
    await rm(outFile, { force: true });

    const cli = this.options.cliPath ?? defaultHyperframesCli();
    const node = this.options.nodePath ?? process.execPath;
    const timeoutMs = opts.timeoutMs ?? this.options.defaultTimeoutMs ?? 30 * 60_000;
    const tailMax = this.options.logTailChars ?? 64 * 1024;
    let log = '';
    let last = -1;
    let lastStage: string | undefined;
    const emit = (p: RenderProgress) => {
      // Progress never goes backwards and 100 is reserved for the verified output.
      const progress = Math.min(99, Math.max(last, Math.round(p.progress)));
      if (progress === last && p.stage === lastStage) return;
      last = progress;
      lastStage = p.stage;
      opts.onProgress?.({ ...p, progress });
    };
    emit({ progress: 0, stage: 'preparing' });

    const started = Date.now();
    const res = await run(node, [cli, ...this.cliArgs(opts)], {
      cwd: dir,
      env: this.childEnv(),
      signal: opts.signal,
      timeoutMs,
      maxOutput: tailMax,
      onLine: (line) => {
        const p = parseHfProgressLine(line);
        if (p) emit(p);
        else if (!isNoise(line)) log = (log + line + '\n').slice(-tailMax);
      },
    });
    const details = { exitCode: res.code, signal: res.signal, logTail: log.slice(-8000), durationMs: res.durationMs };
    if (res.aborted) throw new RenderError('RENDER_CANCELED', 'render canceled', details);
    if (res.timedOut) throw new RenderError('RENDER_TIMEOUT', `render timed out after ${timeoutMs} ms`, details);
    if (res.code !== 0 || !existsSync(outFile)) {
      const reason = lastErrorLine(log) ?? `exit code ${res.code}${res.signal ? ` (${res.signal})` : ''}`;
      throw new RenderError('RENDER_FAILED', `hyperframes render failed: ${reason}`, details);
    }

    let info;
    try {
      info = await probe(outFile);
    } catch (err) {
      throw new RenderError('RENDER_OUTPUT_INVALID', `output is not readable: ${(err as Error).message}`, details);
    }
    if (!info.hasVideo || info.durationSec <= 0) {
      throw new RenderError('RENDER_OUTPUT_INVALID', 'output has no video stream', details);
    }
    const expected = [aspectSize('9:16', opts.quality), aspectSize('1:1', opts.quality), aspectSize('16:9', opts.quality)];
    if (info.width && info.height && !expected.some((s) => s.width === info.width && s.height === info.height)) {
      throw new RenderError(
        'RENDER_OUTPUT_INVALID',
        `output is ${info.width}x${info.height}, which is not a ${opts.quality} frame size`,
        details,
      );
    }
    const size = (await stat(outFile)).size;
    opts.onProgress?.({ progress: 100, stage: 'done' });
    return {
      outFile,
      durationSec: info.durationSec,
      renderMs: Date.now() - started,
      width: info.width,
      height: info.height,
      hasAudio: info.hasAudio,
      sizeBytes: size,
    };
  }
}

function lastErrorLine(log: string): string | null {
  const lines = log.split('\n').map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (/error|failed|✗|cannot|not found|ENOENT|timeout/i.test(l)) return l.slice(0, 500);
  }
  return lines.length ? lines[lines.length - 1]!.slice(0, 500) : null;
}

/** Build the configured renderer from env. */
export function createRenderer(
  env: Pick<Env, 'HYPERFRAMES_BROWSER_PATH'> & Partial<Pick<Env, 'RENDER_TIMEOUT_SEC'>>,
): Renderer {
  return new HyperFramesRenderer({
    ...(env.HYPERFRAMES_BROWSER_PATH ? { browserPath: env.HYPERFRAMES_BROWSER_PATH } : {}),
    ...(env.RENDER_TIMEOUT_SEC ? { defaultTimeoutMs: env.RENDER_TIMEOUT_SEC * 1000 } : {}),
  });
}
