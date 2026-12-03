/*
 * Benchmark runner: compiles each sample with the production composer, renders it with the
 * production renderer (`renderCompiledProject`) at the requested concurrency and records
 * wall time, output size and CPU time per quality.
 */
import { mkdir, rm } from 'node:fs/promises';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileProjectForRender } from '@tadvingari/composer/node';
import {
  HyperFramesRenderer,
  machineSpecs,
  renderCompiledProject,
  runChecked,
  ffmpegBin,
  synthTestVideo,
  uniqueDirName,
  type MachineSpecs,
  type Renderer,
} from '@tadvingari/renderer';
import type { Aspect, Quality } from '@tadvingari/shared';
import type { RenderMeasurement } from './cost';
import { SAMPLE_ASSETS, sampleDoc, type SampleKind } from './samples';

export interface RenderRecord {
  sample: SampleKind;
  quality: Quality;
  watermark: boolean;
  videoSec: number;
  renderMs: number;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  realtimeFactor: number;
}

export interface QualityRun {
  measurement: RenderMeasurement;
  /** Machine-wide busy CPU core-seconds per output minute during the batch (approximate). */
  coreSecondsPerMinute: number;
  records: RenderRecord[];
  failures: Array<{ sample: SampleKind; error: string }>;
}

export interface BenchmarkRun {
  startedAt: string;
  specs: MachineSpecs;
  aspect: Aspect;
  durationSec: number;
  concurrency: number;
  repeats: number;
  samples: SampleKind[];
  qualities: QualityRun[];
}

export interface RunBenchmarkOptions {
  samples: SampleKind[];
  qualities: Quality[];
  aspect?: Aspect;
  durationSec?: number;
  /** Renders in flight at once (default 1). */
  concurrency?: number;
  repeats?: number;
  renderer?: Renderer;
  workDir?: string;
  /** 720p renders carry the free-tier watermark (plan default). Default true. */
  watermark720?: boolean;
  signal?: AbortSignal;
  onRender?: (r: RenderRecord) => void;
}

function busyCoreSeconds(): number {
  let busy = 0;
  for (const c of cpus()) busy += c.times.user + c.times.nice + c.times.sys + c.times.irq;
  return busy / 1000;
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Run `tasks` with at most `limit` in flight; preserves result order. */
export async function runPool<T, R>(tasks: readonly T[], limit: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(tasks.length);
  let next = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= tasks.length) return;
      out[i] = await fn(tasks[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, tasks.length)) }, worker));
  return out;
}

async function synthImage(path: string, pattern: string, signal?: AbortSignal): Promise<void> {
  await runChecked(ffmpegBin(), ['-hide_banner', '-nostats', '-y', '-f', 'lavfi', '-i', `${pattern}=size=1080x1920:rate=1`, '-frames:v', '1', path], {
    ...(signal ? { signal } : {}),
    timeoutMs: 60_000,
  });
}

export async function runBenchmark(opts: RunBenchmarkOptions): Promise<BenchmarkRun> {
  const aspect = opts.aspect ?? '9:16';
  const durationSec = opts.durationSec ?? 30;
  const concurrency = Math.max(1, opts.concurrency ?? 1);
  const repeats = Math.max(1, opts.repeats ?? 1);
  const renderer =
    opts.renderer ??
    new HyperFramesRenderer({
      browserPath: process.env.HYPERFRAMES_BROWSER_PATH,
      // One capture worker per render: throughput comes from concurrent renders (see render-benchmark.md).
      workers: 1,
      parallel: true,
    });
  const work = join(opts.workDir ?? join(tmpdir(), 'tadvingari-render-benchmark'), uniqueDirName('rb'));
  await mkdir(work, { recursive: true });
  const startedAt = new Date().toISOString();
  try {
    const video = join(work, 'source.mp4');
    await synthTestVideo(video, { durationSec, width: 1080, height: 1920, ...(opts.signal ? { signal: opts.signal } : {}) });
    const images = {
      [SAMPLE_ASSETS.image1]: join(work, 'image1.png'),
      [SAMPLE_ASSETS.image2]: join(work, 'image2.png'),
      [SAMPLE_ASSETS.image3]: join(work, 'image3.png'),
    } as Record<string, string>;
    const patterns = ['testsrc2', 'smptehdbars', 'mandelbrot'];
    let k = 0;
    for (const p of Object.values(images)) await synthImage(p, patterns[k++]!, opts.signal);

    const resolveAsset = (assetId: string) => {
      if (assetId === SAMPLE_ASSETS.video) return { kind: 'file' as const, path: video, mime: 'video/mp4' };
      const img = images[assetId];
      if (img) return { kind: 'file' as const, path: img, mime: 'image/png' };
      throw new Error(`benchmark: unknown asset ${assetId}`);
    };

    const qualities: QualityRun[] = [];
    for (const quality of opts.qualities) {
      const watermark = quality === '720p' && (opts.watermark720 ?? true);
      const jobs: SampleKind[] = [];
      for (let r = 0; r < repeats; r++) jobs.push(...opts.samples);
      const failures: QualityRun['failures'] = [];
      const cpu0 = busyCoreSeconds();
      const t0 = performance.now();
      const results = await runPool(jobs, concurrency, async (sample, i): Promise<RenderRecord | null> => {
        const project = compileProjectForRender(sampleDoc(sample, aspect, durationSec), { quality, watermark, resolveAsset });
        const outFile = join(work, `${quality}-${i}-${sample}.mp4`);
        try {
          const res = await renderCompiledProject(renderer, project, {
            outFile,
            quality,
            workRoot: work,
            ...(opts.signal ? { signal: opts.signal } : {}),
          });
          const record: RenderRecord = {
            sample,
            quality,
            watermark,
            videoSec: res.durationSec,
            renderMs: res.renderMs,
            sizeBytes: res.sizeBytes,
            width: res.width,
            height: res.height,
            realtimeFactor: res.durationSec > 0 ? res.renderMs / 1000 / res.durationSec : 0,
          };
          opts.onRender?.(record);
          return record;
        } catch (err) {
          failures.push({ sample, error: err instanceof Error ? err.message : String(err) });
          return null;
        } finally {
          await rm(outFile, { force: true });
        }
      });
      const wallSec = (performance.now() - t0) / 1000;
      const cpuSec = busyCoreSeconds() - cpu0;
      const records = results.filter((r): r is RenderRecord => r !== null);
      const outputSec = records.reduce((s, r) => s + r.videoSec, 0);
      qualities.push({
        measurement: {
          quality,
          concurrency,
          renders: records.length,
          outputSec,
          wallSec,
          outputBytes: records.reduce((s, r) => s + r.sizeBytes, 0),
          benchVcpus: cpus().length,
          medianRealtimeFactor: median(records.map((r) => r.realtimeFactor)),
        },
        coreSecondsPerMinute: outputSec > 0 ? (cpuSec / outputSec) * 60 : 0,
        records,
        failures,
      });
    }
    return { startedAt, specs: machineSpecs(), aspect, durationSec, concurrency, repeats, samples: opts.samples, qualities };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
