/*
 * Test harness: builds a minimal, self-contained HyperFrames project around one template instance
 * (local gsap.min.js + bundled woff2 fonts, no network) and renders it with the hyperframes CLI.
 * Used by render-smoke.test.ts and by `pnpm --filter @tadvingari/templates preview` (scripts/preview.ts).
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { aspectSize, type Aspect, type CaptionSegment, type Quality } from '@tadvingari/shared';
import { defaultParams } from '@tadvingari/shared';
import type { TemplateDef, TemplateOutput, TemplateRenderContext } from '../src/types';
import { BUILTIN_FONT_FACES, fontFaceCss } from '../src/lib/fonts';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
export const PKG_DIR = resolve(here, '..');

export const HYPERFRAMES_BIN = join(dirname(require.resolve('hyperframes/package.json')), 'bin', 'hyperframes.mjs');
export const GSAP_FILE = join(dirname(require.resolve('gsap/package.json')), 'dist', 'gsap.min.js');
export const BROWSER_PATH =
  process.env.HYPERFRAMES_BROWSER_PATH ??
  '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';

export function fontFile(pkg: string, path: string): string {
  return join(dirname(require.resolve(`${pkg}/package.json`)), path);
}

/** A realistic spoken Persian sample with word timings (ZWNJ, digits and an English word). */
export function demoSegments(): CaptionSegment[] {
  const s1 = ['سلام', 'دوستان!', 'امروز', 'می‌خواهیم', 'با', 'هم', 'یک', 'ویدیوی', 'جذاب', 'بسازیم'];
  const s2 = ['فقط', 'در', '۳', 'دقیقه', 'با', 'Tadvingari', 'و', 'هوش', 'مصنوعی'];
  let t = 0.15;
  const mk = (id: string, words: string[]): CaptionSegment => {
    const start = t;
    const ws = words.map((text) => {
      const d = 0.16 + Math.min(0.3, [...text].length * 0.035);
      const w = { text, start: Number(t.toFixed(3)), end: Number((t + d).toFixed(3)) };
      t += d + 0.04;
      return w;
    });
    t += 0.25;
    return { id, start, end: ws[ws.length - 1]!.end, words: ws };
  };
  return [mk('s1', s1), mk('s2', s2)];
}

export interface BuildOptions {
  aspect?: Aspect;
  quality?: Quality;
  /** Clip start on the project timeline. */
  start?: number;
  duration?: number;
  params?: Record<string, string | number | boolean>;
  segments?: CaptionSegment[];
  position?: 'top' | 'center' | 'bottom';
  fontScale?: number;
  instanceId?: string;
  /** Total project length (default start + duration). */
  total?: number;
}

export function makeContext(def: TemplateDef, opts: BuildOptions = {}): TemplateRenderContext {
  const aspect = opts.aspect ?? '9:16';
  const quality = opts.quality ?? '720p';
  const { width, height } = aspectSize(aspect, quality);
  const duration = opts.duration ?? def.meta.defaultDuration;
  return {
    instanceId: opts.instanceId ?? 't_smoke1',
    params: { ...defaultParams(def.meta), ...(opts.params ?? {}) },
    aspect,
    quality,
    width,
    height,
    start: opts.start ?? 0,
    duration,
    timelineVar: 'tl',
    fontFamily: 'Vazirmatn',
    captions:
      def.meta.kind === 'caption'
        ? { segments: opts.segments ?? demoSegments(), position: opts.position ?? 'bottom', fontScale: opts.fontScale ?? 1 }
        : undefined,
    resolveAsset: (id) => `assets/${id}`,
  };
}

const BACKDROP = `radial-gradient(circle at 28% 22%, rgba(255, 196, 120, 0.85), rgba(255, 196, 120, 0) 46%),
radial-gradient(circle at 78% 70%, rgba(80, 160, 255, 0.75), rgba(80, 160, 255, 0) 50%),
linear-gradient(165deg, #2a3350 0%, #5b4a6e 45%, #a3705a 100%)`;

export interface ComposedProject {
  ctx: TemplateRenderContext;
  output: TemplateOutput;
  html: string;
  total: number;
  families: string[];
}

/** Compose the index.html of a one-instance project (pure; no file system). */
export function composeProject(def: TemplateDef, opts: BuildOptions = {}): ComposedProject {
  const ctx = makeContext(def, opts);
  const output = def.render(ctx);
  const total = opts.total ?? ctx.start + ctx.duration;
  const families = output.fonts?.length ? output.fonts : ['Vazirmatn'];
  const html = `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${ctx.width}, height=${ctx.height}">
<title>${def.meta.id}</title>
<script src="gsap.min.js"></script>
<style>
${fontFaceCss(families)}
html, body { margin: 0; padding: 0; width: ${ctx.width}px; height: ${ctx.height}px; overflow: hidden; background: #000; }
#stage { position: relative; width: ${ctx.width}px; height: ${ctx.height}px; overflow: hidden; }
.clip { position: absolute; top: 0; left: 0; width: 100%; height: 100%; visibility: hidden; }
#bg { background: ${BACKDROP}; }
${output.css}
</style>
</head>
<body>
<div id="stage" data-composition-id="smoke" data-start="0" data-width="${ctx.width}" data-height="${ctx.height}">
  <div id="bg" class="clip" data-start="0" data-duration="${total}" data-track-index="0"></div>
  <div id="inst" class="clip" data-start="${ctx.start}" data-duration="${ctx.duration}" data-track-index="1">
${output.html}
  </div>
</div>
<script>
var tl = gsap.timeline({ paused: true });
${output.script}
tl.set({}, {}, ${total});
window.__timelines = window.__timelines || {};
window.__timelines["smoke"] = tl;
</script>
</body>
</html>`;
  return { ctx, output, html, total, families };
}

/** Write index.html + gsap + fonts for one template instance into `dir`. */
export function buildProject(def: TemplateDef, dir: string, opts: BuildOptions = {}): ComposedProject {
  const project = composeProject(def, opts);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'fonts'), { recursive: true });
  copyFileSync(GSAP_FILE, join(dir, 'gsap.min.js'));
  for (const f of BUILTIN_FONT_FACES) {
    if (project.families.includes(f.family)) copyFileSync(fontFile(f.pkg, f.path), join(dir, f.projectPath));
  }
  writeFileSync(join(dir, 'index.html'), project.html);
  return project;
}

export interface RenderResult {
  ok: boolean;
  code: number | null;
  output: string;
  file: string;
}

/** Run `hyperframes render` in `dir` (offline: telemetry, update checks and skills disabled). */
export function renderProject(dir: string, file = 'out.mp4', timeoutMs = 180_000): Promise<RenderResult> {
  return new Promise((resolvePromise) => {
    const outFile = join(dir, file);
    const child = spawn(process.execPath, [HYPERFRAMES_BIN, 'render', '-o', outFile, '--quiet', '--workers', '1'], {
      cwd: dir,
      env: {
        ...process.env,
        HYPERFRAMES_BROWSER_PATH: BROWSER_PATH,
        HYPERFRAMES_NO_TELEMETRY: '1',
        HYPERFRAMES_NO_UPDATE_CHECK: '1',
        HYPERFRAMES_SKIP_SKILLS: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (d: Buffer) => (output += d.toString()));
    child.stderr.on('data', (d: Buffer) => (output += d.toString()));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolvePromise({ ok: code === 0 && existsSync(outFile), code, output, file: outFile });
    });
  });
}

function run(cmd: string, args: string[]): Promise<{ code: number | null; stdout: Buffer; stderr: string }> {
  return new Promise((res) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('close', (code) => res({ code, stdout: Buffer.concat(chunks), stderr }));
  });
}

/** Extract one frame at `t` seconds as PNG. */
export async function extractFrame(video: string, t: number, png: string): Promise<void> {
  const r = await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(t), '-i', video, '-frames:v', '1', png]);
  if (r.code !== 0 || !existsSync(png)) throw new Error(`ffmpeg frame extraction failed: ${r.stderr}`);
}

/** Grey-scale pixels of a frame at `t` (downscaled to w×h) for numeric checks. */
export async function framePixels(video: string, t: number, w = 90, h = 160): Promise<Uint8Array> {
  const r = await run('ffmpeg', [
    '-v', 'error', '-ss', String(t), '-i', video, '-frames:v', '1',
    '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1',
  ]);
  if (r.code !== 0) throw new Error(`ffmpeg pixel read failed: ${r.stderr}`);
  return new Uint8Array(r.stdout);
}

export function stddev(px: Uint8Array): number {
  let sum = 0;
  for (const v of px) sum += v;
  const mean = sum / px.length;
  let sq = 0;
  for (const v of px) sq += (v - mean) ** 2;
  return Math.sqrt(sq / px.length);
}

/** Mean absolute difference of two equally sized frames (0..255). */
export function meanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  let d = 0;
  for (let i = 0; i < n; i++) d += Math.abs(a[i]! - b[i]!);
  return d / n;
}

/** Build a labelled contact sheet from PNG frames with ffmpeg's tile filter. */
export async function contactSheet(pngs: string[], out: string, cols = 5, tileW = 360, tileH = 640): Promise<void> {
  const args = ['-y', '-v', 'error'];
  for (const p of pngs) args.push('-i', p);
  const scaled = pngs.map((_, i) => `[${i}:v]scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2:color=0x111111,pad=${tileW + 8}:${tileH + 8}:4:4:color=0x111111[v${i}]`);
  const rows = Math.ceil(pngs.length / cols);
  const layout = pngs.map((_, i) => `${(i % cols) * (tileW + 8)}_${Math.floor(i / cols) * (tileH + 8)}`).join('|');
  const filter = `${scaled.join(';')};${pngs.map((_, i) => `[v${i}]`).join('')}xstack=inputs=${pngs.length}:layout=${layout}:fill=0x111111[out]`;
  args.push('-filter_complex', filter, '-map', '[out]', '-frames:v', '1', out);
  void rows;
  const r = await run('ffmpeg', args);
  if (r.code !== 0) throw new Error(`contact sheet failed: ${r.stderr}`);
}
