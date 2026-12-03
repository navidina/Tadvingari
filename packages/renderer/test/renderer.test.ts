import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createRenderer,
  HyperFramesRenderer,
  parseHfProgressLine,
  RenderError,
  synthTestVideo,
  type RenderProgress,
} from '../src/index';

const FAKE_CLI = fileURLToPath(new URL('./fixtures/fake-hf.mjs', import.meta.url));

/** Running (not a zombie waiting to be reaped by a non-reaping PID 1 in containers). */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z';
  } catch {
    return false;
  }
}

describe('parseHfProgressLine', () => {
  it('parses @hf-progress lines', () => {
    expect(parseHfProgressLine('@hf-progress {"code":"capture","done":17,"total":120,"pct":33}')).toEqual({
      progress: 33,
      stage: 'capture',
      frame: 17,
      totalFrames: 120,
    });
    expect(parseHfProgressLine('@hf-progress {"code":"assemble","done":0,"total":4,"pct":90}')).toEqual({ progress: 90, stage: 'assemble' });
    expect(parseHfProgressLine('  @hf-progress {"pct":120}')).toEqual({ progress: 100 });
  });

  it('ignores everything else', () => {
    expect(parseHfProgressLine('  ████████░░░  33%  Streaming frame 17/120')).toBeNull();
    expect(parseHfProgressLine('@hf-progress {broken')).toBeNull();
    expect(parseHfProgressLine('@hf-progress {"code":"capture"}')).toBeNull();
    expect(parseHfProgressLine('@hf-result {"version":1}')).toBeNull();
  });
});

describe('HyperFramesRenderer (fake CLI)', () => {
  let dir: string;
  let src: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tadv-renderer-unit-'));
    mkdirSync(join(dir, 'project'));
    writeFileSync(join(dir, 'project', 'index.html'), '<!doctype html><title>x</title>');
    src = join(dir, 'src.mp4');
    await synthTestVideo(src, { durationSec: 2, width: 720, height: 1280 });
  }, 60_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('runs the CLI offline with the right args and reports monotonic progress', async () => {
    const argsFile = join(dir, 'args.json');
    const r = new HyperFramesRenderer({
      cliPath: FAKE_CLI,
      browserPath: '/opt/chrome',
      workers: 2,
      env: { FAKE_MODE: 'ok', FAKE_SRC: src, FAKE_ARGSFILE: argsFile },
    });
    const progress: RenderProgress[] = [];
    const out = join(dir, 'out', 'ok.mp4');
    const res = await r.render(join(dir, 'project'), { outFile: out, quality: '720p', fps: 30, onProgress: (p) => progress.push(p) });
    expect(res.outFile).toBe(resolve(out));
    expect(res.durationSec).toBeCloseTo(2, 1);
    expect([res.width, res.height]).toEqual([720, 1280]);
    expect(res.hasAudio).toBe(true);
    const pcts = progress.map((p) => p.progress);
    expect(pcts[0]).toBe(0);
    expect(pcts[pcts.length - 1]).toBe(100);
    expect(pcts).toEqual([...pcts].sort((a, b) => a - b));
    expect(pcts.filter((p) => p === 100)).toHaveLength(1); // 100 only after verification
    expect(progress.find((p) => p.stage === 'capture' && p.frame === 10)).toEqual({ progress: 30, stage: 'capture', frame: 10, totalFrames: 90 });
    const call = JSON.parse(readFileSync(argsFile, 'utf8'));
    expect(call.args).toEqual(['render', '-o', resolve(out), '--fps', '30', '--quality', 'looks', '--workers', '2']);
    expect(call.cwd).toBe(join(dir, 'project'));
    expect(call.lock).toBe('off');
    expect(call.telemetry).toBe('1');
    expect(call.browser).toBe('/opt/chrome');
  });

  it('rejects an output that does not match the requested quality', async () => {
    const r = new HyperFramesRenderer({ cliPath: FAKE_CLI, env: { FAKE_MODE: 'ok', FAKE_SRC: src } });
    await expect(r.render(join(dir, 'project'), { outFile: join(dir, 'q.mp4'), quality: '1080p' })).rejects.toMatchObject({
      code: 'RENDER_OUTPUT_INVALID',
    });
  });

  it('turns a CLI failure into a RenderError with the log tail', async () => {
    const r = new HyperFramesRenderer({ cliPath: FAKE_CLI, env: { FAKE_MODE: 'fail' } });
    const err = await r.render(join(dir, 'project'), { outFile: join(dir, 'fail.mp4'), quality: '720p' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RenderError);
    const e = err as RenderError;
    expect(e.code).toBe('RENDER_FAILED');
    expect(e.retryable).toBe(true);
    expect(e.message).toContain('composition timeline not found');
    expect(e.messageFa).toMatch(/[؀-ۿ]/);
    expect(e.details.exitCode).toBe(3);
    expect(e.details.logTail).toContain('[INFO] starting');
  });

  it('refuses a directory without index.html', async () => {
    const r = new HyperFramesRenderer({ cliPath: FAKE_CLI });
    await expect(r.render(dir + '/nope', { outFile: join(dir, 'x.mp4'), quality: '720p' })).rejects.toMatchObject({
      code: 'RENDER_INVALID_PROJECT',
      retryable: false,
    });
  });

  it('kills the whole process group on abort', async () => {
    const pidFile = join(dir, 'abort.pid');
    const r = new HyperFramesRenderer({ cliPath: FAKE_CLI, env: { FAKE_MODE: 'hang', FAKE_PIDFILE: pidFile } });
    const ac = new AbortController();
    const seen: number[] = [];
    const p = r.render(join(dir, 'project'), {
      outFile: join(dir, 'abort.mp4'),
      quality: '720p',
      signal: ac.signal,
      onProgress: (x) => {
        seen.push(x.progress);
        if (x.progress >= 21) ac.abort();
      },
    });
    await expect(p).rejects.toMatchObject({ code: 'RENDER_CANCELED', retryable: false });
    expect(seen).toContain(21);
    const grandchild = Number(readFileSync(pidFile, 'utf8'));
    await new Promise((r2) => setTimeout(r2, 200));
    expect(isAlive(grandchild)).toBe(false);
    // An already-aborted signal never starts the CLI.
    await expect(r.render(join(dir, 'project'), { outFile: join(dir, 'a2.mp4'), quality: '720p', signal: AbortSignal.abort() })).rejects.toMatchObject({
      code: 'RENDER_CANCELED',
    });
  });

  it('times out and kills the process group', async () => {
    const pidFile = join(dir, 'timeout.pid');
    const r = new HyperFramesRenderer({ cliPath: FAKE_CLI, env: { FAKE_MODE: 'hang', FAKE_PIDFILE: pidFile } });
    const started = Date.now();
    await expect(r.render(join(dir, 'project'), { outFile: join(dir, 't.mp4'), quality: '720p', timeoutMs: 800 })).rejects.toMatchObject({
      code: 'RENDER_TIMEOUT',
      retryable: true,
    });
    expect(Date.now() - started).toBeLessThan(6000);
    await new Promise((r2) => setTimeout(r2, 200));
    expect(existsSync(pidFile) && isAlive(Number(readFileSync(pidFile, 'utf8')))).toBe(false);
  });

  it('createRenderer wires env', () => {
    const r = createRenderer({ HYPERFRAMES_BROWSER_PATH: '/opt/chrome', RENDER_TIMEOUT_SEC: 60 }) as HyperFramesRenderer;
    expect(r).toBeInstanceOf(HyperFramesRenderer);
    expect(r.name).toBe('hyperframes');
    expect(r.options).toMatchObject({ browserPath: '/opt/chrome', defaultTimeoutMs: 60_000 });
    expect(r.childEnv().HYPERFRAMES_NO_UPDATE_CHECK).toBe('1');
    expect(r.childEnv().HYPERFRAMES_SKIP_SKILLS).toBe('1');
  });
});
