/**
 * Real render smoke test for scene templates: builds a minimal standalone HyperFrames project per
 * scene (local gsap + Vazirmatn, no network), runs the HyperFrames CLI and checks that the frames
 * are not blank, that they animate, and that image params actually load.
 *
 * Skip with SKIP_RENDER=1 (also skipped when the headless browser is missing).
 */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { getTemplate, sceneTemplates } from '../src/index';
import type { SceneDef } from '../src/scenes/index';
import { BROWSER_PATH, buildProject, extractFrame, frameStats, grayPixels, makeProductPng, meanAbsDiff, renderMp4, snapshot } from './scenes-harness';

const NO_BROWSER = !existsSync(BROWSER_PATH);
const SKIP = process.env.SKIP_RENDER === '1' || NO_BROWSER;
if (NO_BROWSER && process.env.SKIP_RENDER !== '1') console.warn(`scene render smoke skipped: no browser at ${BROWSER_PATH}`);

const dirs: string[] = [];
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'tadv-scene-render-'));
  dirs.push(d);
  return d;
}

/**
 * Pixel statistics of a frame (64×64 grayscale): a blank or failed render is flat (tiny standard
 * deviation, few distinct levels) or pure black/white.
 */
async function blankness(png: string): Promise<{ mean: number; std: number; levels: number }> {
  const px = await grayPixels(png);
  const mean = px.reduce((a, v) => a + v, 0) / px.length;
  const std = Math.sqrt(px.reduce((a, v) => a + (v - mean) ** 2, 0) / px.length);
  return { mean, std, levels: new Set(px).size };
}

const looksRendered = (s: { mean: number; std: number; levels: number }) => s.std > 6 && s.levels > 24 && s.mean > 4 && s.mean < 251;

async function expectNotBlank(png: string, label: string): Promise<void> {
  const s = await blankness(png);
  expect(looksRendered(s), `${label}: ${JSON.stringify(s)}`).toBe(true);
  // Cross-check with ffmpeg signalstats: the frame has real luma (not an all-black capture).
  expect((await frameStats(png)).mean, label).toBeGreaterThan(4);
}

/** Run async jobs with bounded concurrency (each snapshot launches its own Chrome). */
async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: n }, async () => {
      for (let it = queue.shift(); it !== undefined; it = queue.shift()) await fn(it);
    }),
  );
}

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe.skipIf(SKIP)('scene render smoke (hyperframes CLI)', () => {
  it('renders the Tahvil countdown to MP4 with moving, non-blank frames', async () => {
    const dir = tmp();
    const def = getTemplate('scene.nowruz-tahvil-countdown') as SceneDef;
    buildProject(dir, { def, aspect: '9:16', duration: 4 });
    const video = await renderMp4(dir);
    const a = await extractFrame(video, 1.0, join(dir, 'a.png'));
    const b = await extractFrame(video, 3.6, join(dir, 'b.png'));
    await expectNotBlank(a, 'countdown@1.0');
    await expectNotBlank(b, 'countdown@3.6');
    expect(meanAbsDiff(await grayPixels(a), await grayPixels(b))).toBeGreaterThan(2);
  }, 300_000);

  it('renders a 16:9 scene to MP4', async () => {
    const dir = tmp();
    const def = getTemplate('scene.edu-quiz') as SceneDef;
    buildProject(dir, { def, aspect: '16:9', duration: 5 });
    const video = await renderMp4(dir);
    await expectNotBlank(await extractFrame(video, 4.5, join(dir, 'f.png')), 'quiz 16:9');
  }, 300_000);

  it('snapshots every scene template at 9:16 without blank frames', async () => {
    const failures: string[] = [];
    await pool([...sceneTemplates], 4, async (def) => {
      const dir = tmp();
      buildProject(dir, { def, aspect: '9:16' });
      const at = Math.round(def.meta.defaultDuration * 0.8 * 10) / 10;
      const [png] = await snapshot(dir, [at], join(dir, 'shots'));
      if (!png) {
        failures.push(`${def.meta.id}: no snapshot`);
        return;
      }
      const s = await blankness(png);
      if (!looksRendered(s)) failures.push(`${def.meta.id}: ${JSON.stringify(s)}`);
    });
    expect(failures).toEqual([]);
  }, 900_000);

  it('loads product images from asset params', async () => {
    const def = getTemplate('scene.shop-product-showcase') as SceneDef;
    const shots: string[] = [];
    for (const withImage of [false, true]) {
      const dir = tmp();
      if (withImage) await makeProductPng(join(dir, 'product.png'));
      buildProject(dir, { def, aspect: '1:1', params: withImage ? { productImage: 'p1' } : {}, assets: withImage ? { p1: 'product.png' } : {} });
      const [png] = await snapshot(dir, [4.5], join(dir, 'shots'));
      expect(png).toBeDefined();
      await expectNotBlank(png!, `showcase image=${withImage}`);
      shots.push(png!);
    }
    expect(meanAbsDiff(await grayPixels(shots[0]!), await grayPixels(shots[1]!))).toBeGreaterThan(1.5);
  }, 300_000);
});
