import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isTextAnimationId } from '@tadvingari/composer';
import { compileProjectForRender } from '@tadvingari/composer/node';
import type { RenderOptions, RenderResult, Renderer } from '@tadvingari/renderer';
import { collectAssetIds, projectDocSchema, type ProjectDoc } from '@tadvingari/shared';
import { getTemplate } from '@tadvingari/templates';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../src/cli';
import { computeCostReport, renderBenchmarkReport } from '../src/report';
import { runBenchmark, runPool, type BenchmarkRun } from '../src/run';
import { pickSamples, SAMPLE_ASSETS, SAMPLE_KINDS, sampleCaptions, sampleDoc } from '../src/samples';

function templateIds(doc: ProjectDoc): string[] {
  const ids = doc.tracks.flatMap((t) => t.clips.flatMap((c) => (c.kind === 'motion' ? [c.templateId] : [])));
  if (doc.captions) ids.push(doc.captions.styleId);
  return ids;
}

describe('sample compositions', () => {
  it.each(SAMPLE_KINDS.flatMap((k) => (['9:16', '16:9'] as const).map((a) => [k, a] as const)))('%s %s is a valid ProjectDoc', (kind, aspect) => {
    const doc = sampleDoc(kind, aspect, 12);
    expect(projectDocSchema.safeParse(doc).success).toBe(true);
    for (const id of templateIds(doc)) expect(getTemplate(id), id).toBeDefined();
    for (const t of doc.tracks) for (const c of t.clips) if (c.kind === 'text') expect(isTextAnimationId(c.animation)).toBe(true);
    for (const a of collectAssetIds(doc)) expect(Object.values(SAMPLE_ASSETS)).toContain(a);
    for (const t of doc.tracks) for (const c of t.clips) expect(c.start + c.duration).toBeLessThanOrEqual(doc.duration + 1e-6);
  });

  it('compiles every sample for render at both qualities', () => {
    for (const kind of SAMPLE_KINDS) {
      for (const quality of ['720p', '1080p'] as const) {
        const project = compileProjectForRender(sampleDoc(kind, '9:16', 8), {
          quality,
          watermark: quality === '720p',
          resolveAsset: (id) => ({ kind: 'file', path: `/tmp/${id}.${id === SAMPLE_ASSETS.video ? 'mp4' : 'png'}`, mime: id === SAMPLE_ASSETS.video ? 'video/mp4' : 'image/png' }),
        });
        expect(Object.keys(project.files)).toContain('index.html');
      }
    }
  });

  it('cycles sample kinds and validates counts', () => {
    expect(pickSamples(7)).toEqual([...SAMPLE_KINDS, SAMPLE_KINDS[0], SAMPLE_KINDS[1]]);
    expect(() => pickSamples(0)).toThrow(RangeError);
    expect(() => sampleDoc('lesson', '9:16', 1)).toThrow(RangeError);
  });

  it('generates monotonic captions inside the range', () => {
    const segs = sampleCaptions(2, 10);
    expect(segs.length).toBeGreaterThan(2);
    let last = 0;
    for (const s of segs) {
      expect(s.start).toBeGreaterThanOrEqual(2);
      expect(s.end).toBeLessThanOrEqual(10);
      for (const w of s.words) {
        expect(w.start).toBeGreaterThanOrEqual(last);
        last = w.end;
      }
    }
  });
});

describe('runPool', () => {
  it('bounds concurrency and keeps order', async () => {
    let inFlight = 0;
    let peak = 0;
    const out = await runPool([1, 2, 3, 4, 5], 2, async (x) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return x * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10]);
    expect(peak).toBe(2);
  });
});

/** Fake renderer: checks the project dir and writes a tiny file instead of launching Chromium. */
class FakeRenderer implements Renderer {
  readonly name = 'fake';
  calls = 0;
  async render(projectDir: string, opts: RenderOptions): Promise<RenderResult> {
    this.calls++;
    const html = await readFile(join(projectDir, 'index.html'), 'utf8');
    if (!html.includes('data-composition-id')) throw new Error('not a HyperFrames composition');
    await new Promise((r) => setTimeout(r, 20));
    await writeFile(opts.outFile, Buffer.alloc(1024 * 1024));
    const height = opts.quality === '720p' ? 1280 : 1920;
    return { outFile: opts.outFile, durationSec: 4, renderMs: 20, width: (height * 9) / 16, height, hasAudio: true, sizeBytes: 1024 * 1024 };
  }
}

describe('runBenchmark with a fake renderer', () => {
  let run: BenchmarkRun;
  const renderer = new FakeRenderer();
  beforeAll(async () => {
    run = await runBenchmark({ samples: pickSamples(3), qualities: ['720p', '1080p'], durationSec: 4, concurrency: 2, renderer });
  });

  it('renders every sample at each quality and aggregates', () => {
    expect(renderer.calls).toBe(6);
    expect(run.qualities.map((q) => q.measurement.quality)).toEqual(['720p', '1080p']);
    const q = run.qualities[0]!;
    expect(q.failures).toEqual([]);
    expect(q.measurement).toMatchObject({ renders: 3, outputSec: 12, outputBytes: 3 * 1024 * 1024, concurrency: 2 });
    expect(q.records.every((r) => r.watermark)).toBe(true);
    expect(run.qualities[1]!.records.every((r) => !r.watermark)).toBe(true);
  });

  it('renders a Persian report with cost tables', () => {
    const md = renderBenchmarkReport(run, [{ label: 'تست', server: { priceRialPerHour: 500_000, vcpus: 8 }, peakOutputMinutesPerHour: 300 }]);
    expect(md).toContain('# گزارش بنچمارک رندر');
    expect(md).toContain('هزینهٔ هر دقیقهٔ خروجی');
    expect(md).toContain('رایگان');
    expect(md).not.toMatch(/NaN|undefined/);
    const cr = computeCostReport(run.qualities.map((x) => x.measurement), { server: { priceRialPerHour: 500_000, vcpus: 8 } });
    expect(cr.costs).toHaveLength(2);
    expect(cr.plans.map((p) => p.planId).sort()).toEqual(['business', 'free', 'pro']);
  });

  it('records failures without aborting the batch', async () => {
    const failing: Renderer = { name: 'boom', render: async () => Promise.reject(new Error('chrome crashed')) };
    const r = await runBenchmark({ samples: pickSamples(2), qualities: ['720p'], durationSec: 3, renderer: failing });
    expect(r.qualities[0]!.measurement.renders).toBe(0);
    expect(r.qualities[0]!.failures.map((f) => f.error)).toEqual(['chrome crashed', 'chrome crashed']);
    expect(renderBenchmarkReport(r, [])).toContain('## خطاها');
  });
});

describe('CLI cost', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'rb-cli-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('recomputes cost from a saved run', async () => {
    const runFile = join(dir, 'run.json');
    await writeFile(
      runFile,
      JSON.stringify({
        qualities: [
          { measurement: { quality: '720p', concurrency: 2, renders: 4, outputSec: 120, wallSec: 120, outputBytes: 1e8, benchVcpus: 4, medianRealtimeFactor: 2 } },
        ],
      }),
    );
    const out = join(dir, 'cost.md');
    expect(await main(['cost', '--from', runFile, '--price-rial-hour', '600000', '--utilization', '0.5', '--out', out])).toBe(0);
    const md = await readFile(out, 'utf8');
    // 600,000 / (60 × 0.5) = 20,000 Rial per output minute
    expect(md).toContain('۲۰٬۰۰۰');
  });

  it('validates flags', async () => {
    await expect(main(['cost', '--from', join(dir, 'missing.json'), '--price-rial-hour', '1'])).rejects.toThrow();
    await expect(main(['run', '--qualities', '4k'])).rejects.toThrow(/qualities/);
    await expect(main(['run', '--utilization', '2', '--price-rial-hour', '1'])).rejects.toThrow(/utilization/);
    await expect(main(['nope'])).rejects.toThrow(/unknown command/);
  });
});

const BROWSER = process.env.HYPERFRAMES_BROWSER_PATH ?? '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';

describe.skipIf(!existsSync(BROWSER))('real HyperFrames render', () => {
  it('renders a 3 s Nowruz sample at 720p and prices it', async () => {
    process.env.HYPERFRAMES_BROWSER_PATH = BROWSER;
    const run = await runBenchmark({ samples: ['nowruz-greeting'], qualities: ['720p'], durationSec: 3, concurrency: 1 });
    const q = run.qualities[0]!;
    expect(q.failures).toEqual([]);
    expect(q.records[0]!.height).toBe(1280);
    expect(q.records[0]!.videoSec).toBeGreaterThan(2.5);
    const cr = computeCostReport([q.measurement], { server: { priceRialPerHour: 500_000, vcpus: 8 } });
    expect(cr.costs[0]!.totalRialPerMinute).toBeGreaterThan(0);
    expect(Number.isFinite(cr.costs[0]!.totalRialPerMinute)).toBe(true);
  });
});
