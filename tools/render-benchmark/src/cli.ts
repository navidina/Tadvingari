#!/usr/bin/env -S tsx
/*
 * render-benchmark — render N sample compositions and compute render cost per output minute.
 *
 *   pnpm --filter @tadvingari/render-benchmark start run [--samples 10] [--qualities 720p,1080p]
 *        [--seconds 30] [--aspect 9:16] [--concurrency 2] [--repeats 1]
 *        [--price-rial-hour 450000] [--server-vcpus 8] [--utilization 0.6] [--scaling 1]
 *        [--storage-rial-gb-month 0] [--retention-months 1] [--egress-rial-gb 0] [--downloads 1]
 *        [--peak-minutes-hour 600] [--out report.md] [--json run.json]
 *   pnpm --filter @tadvingari/render-benchmark start cost --from run.json --price-rial-hour 450000 [...same cost flags]
 *
 * Env: HYPERFRAMES_BROWSER_PATH (and HYPERFRAMES_NO_TELEMETRY / NO_UPDATE_CHECK / SKIP_SKILLS, forced by the renderer).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { cpus } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ASPECTS, QUALITIES, type Aspect, type Quality } from '@tadvingari/shared';
import type { RenderMeasurement } from './cost';
import { computeCostReport, renderBenchmarkReport, renderCostSection, type CostScenario } from './report';
import { runBenchmark, type BenchmarkRun } from './run';
import { pickSamples, SAMPLE_KINDS, type SampleKind } from './samples';

const USAGE = `usage:
  render-benchmark run  [--samples N] [--kinds ${SAMPLE_KINDS.join(',')}] [--qualities 720p,1080p]
                        [--seconds 30] [--aspect 9:16|1:1|16:9] [--concurrency N] [--repeats N]
                        [cost flags] [--out report.md] [--json run.json]
  render-benchmark cost --from run.json [cost flags] [--out report.md]
cost flags:
  --price-rial-hour R   server price per hour (Rial)           (required for cost tables)
  --server-vcpus N      vCPUs of that server (default: this machine)
  --utilization U       busy fraction of paid time, 0..1        (default 0.6)
  --scaling E           per-vCPU throughput vs this machine     (default 1)
  --storage-rial-gb-month R  --retention-months M  --egress-rial-gb R  --downloads N
  --peak-minutes-hour M output minutes per hour at peak (fleet sizing)`;

const OPTIONS = {
  samples: { type: 'string' },
  kinds: { type: 'string' },
  qualities: { type: 'string' },
  seconds: { type: 'string' },
  aspect: { type: 'string' },
  concurrency: { type: 'string' },
  repeats: { type: 'string' },
  'price-rial-hour': { type: 'string' },
  'server-vcpus': { type: 'string' },
  utilization: { type: 'string' },
  scaling: { type: 'string' },
  'storage-rial-gb-month': { type: 'string' },
  'retention-months': { type: 'string' },
  'egress-rial-gb': { type: 'string' },
  downloads: { type: 'string' },
  'peak-minutes-hour': { type: 'string' },
  from: { type: 'string' },
  out: { type: 'string' },
  json: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>['values'];

function num(v: string | undefined, name: string, opts: { int?: boolean; min?: number; max?: number } = {}): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || (opts.int && !Number.isInteger(n)) || (opts.min !== undefined && n < opts.min) || (opts.max !== undefined && n > opts.max)) {
    throw new Error(`--${name}: invalid value "${v}"`);
  }
  return n;
}

/** Build the cost scenario from CLI flags (null when no server price was given). */
export function scenarioFromFlags(v: Values, defaultVcpus: number): CostScenario | null {
  const price = num(v['price-rial-hour'], 'price-rial-hour', { min: 0 });
  if (price === undefined) return null;
  const vcpus = num(v['server-vcpus'], 'server-vcpus', { int: true, min: 1 }) ?? defaultVcpus;
  const scenario: CostScenario = {
    label: `${vcpus} vCPU`,
    server: {
      priceRialPerHour: price,
      vcpus,
      utilization: num(v.utilization, 'utilization', { min: 0.01, max: 1 }) ?? 0.6,
      scalingEfficiency: num(v.scaling, 'scaling', { min: 0.01 }) ?? 1,
    },
    storage: {
      storageRialPerGbMonth: num(v['storage-rial-gb-month'], 'storage-rial-gb-month', { min: 0 }) ?? 0,
      retentionMonths: num(v['retention-months'], 'retention-months', { min: 0 }) ?? 1,
      egressRialPerGb: num(v['egress-rial-gb'], 'egress-rial-gb', { min: 0 }) ?? 0,
      downloadsPerVideo: num(v.downloads, 'downloads', { min: 0 }) ?? 1,
    },
  };
  const peak = num(v['peak-minutes-hour'], 'peak-minutes-hour', { min: 0 });
  if (peak !== undefined) scenario.peakOutputMinutesPerHour = peak;
  return scenario;
}

function parseList<T extends string>(raw: string | undefined, allowed: readonly T[], name: string, fallback: T[]): T[] {
  if (!raw) return fallback;
  const items = raw.split(',').map((s) => s.trim()).filter(Boolean);
  for (const i of items) if (!(allowed as readonly string[]).includes(i)) throw new Error(`--${name}: "${i}" is not one of ${allowed.join(', ')}`);
  return items as T[];
}

function isMeasurement(x: unknown): x is RenderMeasurement {
  const m = x as RenderMeasurement;
  return typeof m === 'object' && m !== null && typeof m.quality === 'string' && typeof m.outputSec === 'number' && typeof m.wallSec === 'number' && typeof m.benchVcpus === 'number';
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const { values } = parseArgs({ args: rest, options: OPTIONS, allowPositionals: true });
  if (!command || values.help || command === 'help') {
    console.log(USAGE);
    return command ? 0 : 1;
  }

  if (command === 'cost') {
    if (!values.from) throw new Error('--from <run.json> is required');
    const run = JSON.parse(await readFile(resolve(values.from), 'utf8')) as Partial<BenchmarkRun>;
    const measurements = (run.qualities ?? []).map((q) => q.measurement);
    if (measurements.length === 0 || !measurements.every(isMeasurement)) throw new Error(`${values.from}: no measurements (expected a JSON file written by "run --json")`);
    const scenario = scenarioFromFlags(values, measurements[0]!.benchVcpus);
    if (!scenario) throw new Error('--price-rial-hour is required for "cost"');
    const md = `# هزینهٔ رندر هر دقیقه (از اندازه‌گیری ذخیره‌شده)\n\n${renderCostSection(computeCostReport(measurements, scenario))}`;
    if (values.out) await writeFile(resolve(values.out), md);
    else process.stdout.write(md);
    return 0;
  }

  if (command === 'run') {
    const kinds = parseList<SampleKind>(values.kinds, SAMPLE_KINDS, 'kinds', [...SAMPLE_KINDS]);
    const n = num(values.samples, 'samples', { int: true, min: 1 }) ?? kinds.length;
    const samples = pickSamples(n).map((_, i) => kinds[i % kinds.length]!);
    const qualities = parseList<Quality>(values.qualities, QUALITIES, 'qualities', ['720p', '1080p']);
    const aspect = parseList<Aspect>(values.aspect, ASPECTS, 'aspect', ['9:16'])[0]!;
    const scenario = scenarioFromFlags(values, cpus().length);
    const run = await runBenchmark({
      samples,
      qualities,
      aspect,
      durationSec: num(values.seconds, 'seconds', { min: 3 }) ?? 30,
      concurrency: num(values.concurrency, 'concurrency', { int: true, min: 1 }) ?? 1,
      repeats: num(values.repeats, 'repeats', { int: true, min: 1 }) ?? 1,
      onRender: (r) => console.error(`${r.quality} ${r.sample}: ${(r.renderMs / 1000).toFixed(1)} s (×${r.realtimeFactor.toFixed(2)})`),
    });
    const md = renderBenchmarkReport(run, scenario ? [scenario] : []);
    if (values.out) await writeFile(resolve(values.out), md);
    else process.stdout.write(md);
    if (values.json) await writeFile(resolve(values.json), `${JSON.stringify(run, null, 2)}\n`);
    return run.qualities.some((q) => q.failures.length > 0) ? 2 : 0;
  }

  throw new Error(`unknown command "${command}"\n${USAGE}`);
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
