import { spawn } from 'node:child_process';

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Called for every complete stdout/stderr line. */
  onLine?: (line: string, stream: 'stdout' | 'stderr') => void;
  /** Keep stdout as a Buffer (binary output). */
  binaryStdout?: boolean;
  /** Max characters of each stream kept in the result (tail). Default 1 MiB. */
  maxOutput?: number;
}

export interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stdoutBuffer: Buffer;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
  durationMs: number;
}

/** Thrown by `runChecked` when a process exits non-zero, times out or is aborted. */
export class ProcessError extends Error {
  constructor(
    message: string,
    readonly result: RunResult,
    readonly command: string,
  ) {
    super(message);
    this.name = 'ProcessError';
  }
}

function tail(s: string, max: number): string {
  return s.length > max ? s.slice(s.length - max) : s;
}

/**
 * Spawn a process in its own process group (so a timeout/abort kills its children too, e.g.
 * Chrome under the HyperFrames CLI) and collect its output.
 */
export function run(cmd: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const max = opts.maxOutput ?? 1024 * 1024;
  const started = Date.now();
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      resolve({ code: null, signal: null, stdout: '', stdoutBuffer: Buffer.alloc(0), stderr: '', timedOut: false, aborted: true, durationMs: 0 });
      return;
    }
    const child = spawn(cmd, [...args], {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    let stdout = '';
    let stderr = '';
    const chunks: Buffer[] = [];
    const partial = { stdout: '', stderr: '' };
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const killTree = (sig: NodeJS.Signals) => {
      if (child.pid === undefined || child.exitCode !== null) return;
      try {
        if (process.platform !== 'win32') process.kill(-child.pid, sig);
        else child.kill(sig);
      } catch {
        try {
          child.kill(sig);
        } catch {
          /* already gone */
        }
      }
    };
    let hardKill: NodeJS.Timeout | undefined;
    const terminate = () => {
      killTree('SIGTERM');
      hardKill = setTimeout(() => killTree('SIGKILL'), 3000);
      hardKill.unref();
    };
    const timer =
      opts.timeoutMs && opts.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            terminate();
          }, opts.timeoutMs)
        : undefined;
    const onAbort = () => {
      aborted = true;
      terminate();
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    const feed = (stream: 'stdout' | 'stderr', data: Buffer) => {
      const text = data.toString('utf8');
      if (stream === 'stdout') {
        if (opts.binaryStdout) chunks.push(data);
        else stdout = tail(stdout + text, max);
      } else stderr = tail(stderr + text, max);
      if (!opts.onLine) return;
      const buf = partial[stream] + text;
      const lines = buf.split(/\r?\n|\r/);
      partial[stream] = lines.pop() ?? '';
      for (const line of lines) if (line) opts.onLine(line, stream);
    };
    child.stdout!.on('data', (d: Buffer) => feed('stdout', d));
    child.stderr!.on('data', (d: Buffer) => feed('stderr', d));
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (hardKill) clearTimeout(hardKill);
      opts.signal?.removeEventListener('abort', onAbort);
      // Make sure nothing of the group survives (e.g. orphaned browser processes).
      if (timedOut || aborted) killTree('SIGKILL');
      for (const stream of ['stdout', 'stderr'] as const) {
        if (partial[stream] && opts.onLine) opts.onLine(partial[stream], stream);
      }
      resolve({
        code,
        signal,
        stdout,
        stdoutBuffer: Buffer.concat(chunks),
        stderr,
        timedOut,
        aborted,
        durationMs: Date.now() - started,
      });
    });
  });
}

/** `run` that throws a `ProcessError` unless the process exited with code 0. */
export async function runChecked(cmd: string, args: readonly string[], opts: RunOptions = {}): Promise<RunResult> {
  const res = await run(cmd, args, opts);
  if (res.code !== 0 || res.timedOut || res.aborted) {
    const why = res.aborted ? 'aborted' : res.timedOut ? 'timed out' : `exited with code ${res.code}${res.signal ? ` (${res.signal})` : ''}`;
    const detail = tail(res.stderr.trim() || res.stdout.trim(), 2000);
    throw new ProcessError(`${cmd} ${why}${detail ? `: ${detail}` : ''}`, res, `${cmd} ${args.join(' ')}`);
  }
  return res;
}
