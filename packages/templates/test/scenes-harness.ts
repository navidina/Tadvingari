/**
 * Test/dev harness: wraps a template's render output in a minimal standalone HyperFrames project
 * (local gsap + Vazirmatn, no network) and drives the HyperFrames CLI to render or snapshot it.
 * Not a test file itself (vitest only collects *.test.ts).
 */
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { aspectSize, defaultParams, type Aspect, type MotionParamValue, type Quality } from '@tadvingari/shared';
import type { TemplateBrand, TemplateDef, TemplateOutput } from '../src/types';

const run = promisify(execFile);
const require = createRequire(import.meta.url);

export const BROWSER_PATH =
  process.env.HYPERFRAMES_BROWSER_PATH ??
  '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';

export const HF_ENV = {
  ...process.env,
  HYPERFRAMES_BROWSER_PATH: BROWSER_PATH,
  HYPERFRAMES_NO_TELEMETRY: '1',
  HYPERFRAMES_NO_UPDATE_CHECK: '1',
  HYPERFRAMES_SKIP_SKILLS: '1',
};

export function hyperframesBin(): string {
  const pkg = require.resolve('hyperframes/package.json');
  return join(dirname(pkg), 'bin', 'hyperframes.mjs');
}

export function gsapPath(): string {
  return join(dirname(require.resolve('gsap/package.json')), 'dist', 'gsap.min.js');
}

export function vazirmatnPath(): string {
  return join(dirname(require.resolve('vazirmatn/package.json')), 'fonts', 'webfonts', 'Vazirmatn[wght].woff2');
}

export interface HarnessItem {
  def: TemplateDef;
  aspect: Aspect;
  quality?: Quality;
  duration?: number;
  params?: Record<string, MotionParamValue>;
  brand?: TemplateBrand;
  /** asset id → relative file path inside the project dir */
  assets?: Record<string, string>;
  instanceId?: string;
}

export interface BuiltProject {
  dir: string;
  width: number;
  height: number;
  duration: number;
  output: TemplateOutput;
  html: string;
}

/** Write `index.html`, `gsap.min.js` and `fonts/vazirmatn.woff2` into `dir`. */
export function buildProject(dir: string, item: HarnessItem): BuiltProject {
  const { width, height } = aspectSize(item.aspect, item.quality ?? '720p');
  const duration = item.duration ?? item.def.meta.defaultDuration;
  const output = item.def.render({
    instanceId: item.instanceId ?? 'm_test1',
    params: { ...defaultParams(item.def.meta), ...(item.params ?? {}) },
    aspect: item.aspect,
    quality: item.quality ?? '720p',
    width,
    height,
    start: 0,
    duration,
    timelineVar: 'tl',
    fontFamily: 'Vazirmatn',
    brand: item.brand,
    resolveAsset: (id) => item.assets?.[id] ?? '',
  });
  mkdirSync(join(dir, 'fonts'), { recursive: true });
  copyFileSync(gsapPath(), join(dir, 'gsap.min.js'));
  copyFileSync(vazirmatnPath(), join(dir, 'fonts', 'vazirmatn.woff2'));
  const html = `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="UTF-8"/>
<meta name="viewport" content="width=${width}, height=${height}"/>
<meta data-composition-id="scene-test" data-width="${width}" data-height="${height}"/>
<script src="gsap.min.js"></script>
<style>
@font-face{font-family:"Vazirmatn";src:url(fonts/vazirmatn.woff2) format("woff2");font-weight:100 900;font-display:block}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${width}px;height:${height}px;overflow:hidden;background:#000}
#stage{position:relative;width:${width}px;height:${height}px;overflow:hidden}
.clip{position:absolute;left:0;top:0;width:100%;height:100%;visibility:hidden}
${output.css}
</style></head><body>
<div id="stage" data-composition-id="scene-test" data-start="0" data-width="${width}" data-height="${height}">
<div id="m1" class="clip" data-start="0" data-duration="${duration}" data-track-index="0">${output.html}</div>
</div>
<script>
var tl = gsap.timeline({ paused: true });
${output.script}
window.__timelines = window.__timelines || {};
window.__timelines["scene-test"] = tl;
</script>
</body></html>
`;
  writeFileSync(join(dir, 'index.html'), html);
  return { dir, width, height, duration, output, html };
}

/** `hyperframes render -o out.mp4 -q <quality>` in the project dir. */
export async function renderMp4(dir: string, opts: { quality?: 'draft' | 'looks'; timeoutMs?: number } = {}): Promise<string> {
  const out = join(dir, 'out.mp4');
  await run(process.execPath, [hyperframesBin(), 'render', '-o', out, '-q', opts.quality ?? 'draft', '--quiet'], {
    cwd: dir,
    env: HF_ENV,
    timeout: opts.timeoutMs ?? 240_000,
    maxBuffer: 32 * 1024 * 1024,
  });
  return out;
}

/** 400x400 PNG product stand-in (gradient disc on a transparent background), made with ffmpeg. */
export async function makeProductPng(path: string): Promise<string> {
  await run('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    "color=c=black@0.0:s=400x400,format=rgba,geq=r='255*(X/W)':g='120+100*(Y/H)':b='200':a='if(lt(hypot(X-200,Y-200),170),255,0)'",
    '-frames:v',
    '1',
    path,
  ]);
  return path;
}

/** Downscaled grayscale pixels of an image (for cheap frame comparisons). */
export async function grayPixels(png: string, w = 64, h = 64): Promise<Uint8Array> {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', png, '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], {
    encoding: 'buffer',
    maxBuffer: 16 * 1024 * 1024,
  });
  return new Uint8Array(stdout as unknown as Buffer);
}

/** Mean absolute difference (0..255) of two equally sized pixel arrays. */
export function meanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) sum += Math.abs(a[i]! - b[i]!);
  return sum / Math.max(1, Math.min(a.length, b.length));
}

/** Extract one frame of a video as PNG with ffmpeg. */
export async function extractFrame(video: string, atSec: number, png: string): Promise<string> {
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(atSec), '-i', video, '-frames:v', '1', png]);
  return png;
}

/** `hyperframes snapshot --at …` — returns PNG paths in time order. */
export async function snapshot(dir: string, times: number[], outDir: string, timeoutMs = 120_000): Promise<string[]> {
  mkdirSync(outDir, { recursive: true });
  await run(
    process.execPath,
    [hyperframesBin(), 'snapshot', dir, '--at', times.join(','), '--no-end', '--keep', '-o', outDir],
    { cwd: dir, env: HF_ENV, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 },
  );
  return readdirSync(outDir)
    .filter((f) => f.endsWith('.png'))
    .map((f) => join(outDir, f))
    .filter((f) => existsSync(f));
}

/** Mean/stddev of a PNG's luma via ffmpeg signalstats — used to assert a frame is not blank. */
export async function frameStats(png: string): Promise<{ mean: number; stddev: number; colors: number }> {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `movie=${png.replace(/([\\:',\[\]])/g, '\\$1')},signalstats`,
    '-show_entries',
    'frame_tags=lavfi.signalstats.YAVG,lavfi.signalstats.YLOW,lavfi.signalstats.YHIGH,lavfi.signalstats.UAVG,lavfi.signalstats.VAVG',
    '-of',
    'json',
  ]);
  const tags = (JSON.parse(stdout) as { frames: { tags: Record<string, string> }[] }).frames[0]?.tags ?? {};
  const yLow = Number(tags['lavfi.signalstats.YLOW']);
  const yHigh = Number(tags['lavfi.signalstats.YHIGH']);
  return { mean: Number(tags['lavfi.signalstats.YAVG']), stddev: (yHigh - yLow) / 4, colors: yHigh - yLow };
}
