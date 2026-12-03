import { mkdir, rm } from 'node:fs/promises';
import { cpus, freemem, platform, release, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import type { CompileOptions } from '@tadvingari/composer';
import { compileProjectForRender } from '@tadvingari/composer/node';
import {
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  emptyProjectDoc,
  type Aspect,
  type CaptionSegment,
  type ProjectDoc,
  type Quality,
} from '@tadvingari/shared';
import { synthTestVideo } from './ffmpeg';
import { HyperFramesRenderer } from './hyperframes';
import { renderCompiledProject, uniqueDirName } from './project';
import type { Renderer } from './types';

export interface MachineSpecs {
  cpuModel: string;
  cores: number;
  memoryGb: number;
  freeMemoryGb: number;
  platform: string;
  kernel: string;
  node: string;
}

export function machineSpecs(): MachineSpecs {
  const c = cpus();
  return {
    cpuModel: c[0]?.model.trim() ?? 'unknown',
    cores: c.length,
    memoryGb: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
    freeMemoryGb: Math.round((freemem() / 1024 ** 3) * 10) / 10,
    platform: platform(),
    kernel: release(),
    node: process.version,
  };
}

export interface BenchmarkCase {
  aspect: Aspect;
  quality: Quality;
  watermark: boolean;
}

export interface BenchmarkResult extends BenchmarkCase {
  videoSec: number;
  /** Wall-clock render time (ms), median of the repeats. */
  renderMs: number;
  /** Render seconds per second of output (lower is better). */
  realtimeFactor: number;
  /** Machine-wide busy CPU core-seconds spent per minute of output (approximate). */
  coreSecondsPerMinute: number;
  /** Server cost per output minute when `costPerCoreHourUsd` is given. */
  costUsdPerMinute: number | null;
  sizeBytes: number;
  runs: number[];
}

export interface BenchmarkOptions {
  /** Output length in seconds (default 30 — a typical reel). */
  durationSec?: number;
  cases?: BenchmarkCase[];
  repeats?: number;
  renderer?: Renderer;
  workDir?: string;
  /** Price of one vCPU-hour (USD) to turn core-seconds into money. */
  costPerCoreHourUsd?: number;
  onCase?: (r: BenchmarkResult) => void;
  /** Extra compile options (e.g. a custom template registry). */
  compile?: Partial<Omit<CompileOptions, 'mode' | 'quality' | 'watermark' | 'resolveAsset'>>;
}

function busyCoreSeconds(): number {
  let busy = 0;
  for (const c of cpus()) busy += c.times.user + c.times.nice + c.times.sys + c.times.irq;
  return busy / 1000;
}

function captionsFor(duration: number): CaptionSegment[] {
  const words = 'سلام دوستان امروز می‌خواهیم با هم یک ویدیوی کوتاه و جذاب برای اینستاگرام بسازیم'.split(' ');
  const segs: CaptionSegment[] = [];
  let t = 0.3;
  let i = 0;
  while (t < duration - 1) {
    const ws = [];
    const segStart = t;
    for (let k = 0; k < 4 && t < duration - 0.5; k++) {
      ws.push({ text: words[i++ % words.length]!, start: Math.round(t * 100) / 100, end: Math.round((t + 0.4) * 100) / 100 });
      t += 0.48;
    }
    segs.push({ id: `s${segs.length + 1}`, start: segStart, end: ws[ws.length - 1]!.end, words: ws });
    t += 0.3;
  }
  return segs;
}

/** The benchmark document: a talking-head style video + title text + animated captions. */
export function benchmarkDoc(aspect: Aspect, durationSec: number): ProjectDoc {
  const doc = emptyProjectDoc(aspect);
  doc.duration = durationSec;
  doc.tracks = [
    {
      id: 'video',
      kind: 'video',
      clips: [
        {
          id: 'main',
          kind: 'video',
          assetId: 'bench-video',
          start: 0,
          duration: durationSec,
          mediaStart: 0,
          speed: 1,
          volume: 1,
          fit: 'cover',
          transform: { ...DEFAULT_TRANSFORM },
          transitionIn: { type: 'fade', duration: 0.4 },
        },
      ],
    },
    {
      id: 'title',
      kind: 'text',
      clips: [
        {
          id: 'title',
          kind: 'text',
          text: 'سه نکته برای ریلز بهتر',
          style: { ...DEFAULT_TEXT_STYLE, background: '#7c3aedcc' },
          animation: 'pop',
          start: 0.3,
          duration: Math.min(5, durationSec - 0.3),
          transform: { ...DEFAULT_TRANSFORM, y: 18 },
        },
      ],
    },
  ];
  doc.captions = { styleId: 'caption.karaoke', position: 'bottom', fontScale: 1, enabled: true, segments: captionsFor(durationSec) };
  return doc;
}

/**
 * Phase-0 render cost benchmark: renders a `durationSec` reel for each case and reports wall
 * time, realtime factor and CPU core-seconds per output minute.
 */
export async function renderCostBenchmark(opts: BenchmarkOptions = {}): Promise<{ specs: MachineSpecs; results: BenchmarkResult[] }> {
  const durationSec = opts.durationSec ?? 30;
  const cases = opts.cases ?? [
    { aspect: '9:16', quality: '720p', watermark: true },
    { aspect: '9:16', quality: '1080p', watermark: false },
  ];
  const repeats = Math.max(1, opts.repeats ?? 1);
  const renderer = opts.renderer ?? new HyperFramesRenderer({ browserPath: process.env.HYPERFRAMES_BROWSER_PATH });
  const work = join(opts.workDir ?? join(tmpdir(), 'tadvingari-bench'), uniqueDirName('bench'));
  await mkdir(work, { recursive: true });
  try {
    const source = join(work, 'source.mp4');
    await synthTestVideo(source, { durationSec, width: 1080, height: 1920, silentRanges: [] });
    const results: BenchmarkResult[] = [];
    for (const c of cases) {
      const project = compileProjectForRender(benchmarkDoc(c.aspect, durationSec), {
        ...opts.compile,
        quality: c.quality,
        watermark: c.watermark,
        resolveAsset: () => ({ kind: 'file', path: source, mime: 'video/mp4' }),
      });
      const runs: number[] = [];
      const cpu: number[] = [];
      let size = 0;
      let videoSec = 0;
      for (let i = 0; i < repeats; i++) {
        const out = join(work, `${c.aspect.replace(':', 'x')}-${c.quality}-${i}.mp4`);
        const cpu0 = busyCoreSeconds();
        const res = await renderCompiledProject(renderer, project, { outFile: out, quality: c.quality, workRoot: work });
        cpu.push(busyCoreSeconds() - cpu0);
        runs.push(res.renderMs);
        size = res.sizeBytes;
        videoSec = res.durationSec;
        await rm(out, { force: true });
      }
      const median = [...runs].sort((a, b) => a - b)[Math.floor(runs.length / 2)]!;
      const medianCpu = [...cpu].sort((a, b) => a - b)[Math.floor(cpu.length / 2)]!;
      const coreSecondsPerMinute = (medianCpu / Math.max(0.001, videoSec)) * 60;
      const result: BenchmarkResult = {
        ...c,
        videoSec,
        renderMs: median,
        realtimeFactor: Math.round((median / 1000 / Math.max(0.001, videoSec)) * 100) / 100,
        coreSecondsPerMinute: Math.round(coreSecondsPerMinute),
        costUsdPerMinute:
          opts.costPerCoreHourUsd !== undefined ? Math.round((coreSecondsPerMinute / 3600) * opts.costPerCoreHourUsd * 1e5) / 1e5 : null,
        sizeBytes: size,
        runs,
      };
      results.push(result);
      opts.onCase?.(result);
    }
    return { specs: machineSpecs(), results };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
