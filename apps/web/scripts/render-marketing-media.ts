/*
 * Renders the marketing media served from `public/`:
 *   public/samples/hero.mp4 (+ hero.jpg poster)  — landing hero loop (9:16, 720p, no watermark)
 *   public/templates/<templateId>.jpg             — gallery poster of every built-in template
 *   public/og.jpg                                 — 1200×630 social card (Open Graph / Twitter)
 *
 * Uses the production composer + HyperFrames renderer, so the media show exactly what users get.
 * Offline: fonts, GSAP and the runtime come from node_modules.
 *
 *   pnpm --filter @tadvingari/web media             # all (skips existing posters)
 *   pnpm --filter @tadvingari/web media -- --force  # re-render everything
 *   pnpm --filter @tadvingari/web media -- --only=hero|posters|og
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileProjectForRender } from '@tadvingari/composer/node';
import { ffmpegBin, HyperFramesRenderer, renderCompiledProject, runChecked } from '@tadvingari/renderer';
import { emptyProjectDoc, type CaptionSegment, type Clip, type ProjectDoc } from '@tadvingari/shared';
import { ALL_TEMPLATES, createQuickVideoDoc } from '@tadvingari/templates';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(here, '../public');
const args = new Set(process.argv.slice(2));
/** Committed sample videos stay under ~3 MB each. */
const MAX_MP4_BYTES = 3 * 1024 * 1024;
const force = args.has('--force');
const only = [...args].find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? null;

const BACKDROP = 'linear-gradient(160deg, #2a0f6b 0%, #4815af 45%, #d96506 100%)';
const CAPTION_WORDS = 'زیرنویس فارسی خودکار با فونت درست و زمان‌بندی کلمه‌به‌کلمه برای ریلز شما'.split(' ');

const renderer = new HyperFramesRenderer({
  ...(process.env.HYPERFRAMES_BROWSER_PATH ? { browserPath: process.env.HYPERFRAMES_BROWSER_PATH } : {}),
});

function captions(from: number, to: number, perSegment = 3): CaptionSegment[] {
  const segs: CaptionSegment[] = [];
  let t = from + 0.15;
  let i = 0;
  while (t < to - 0.6) {
    const start = t;
    const words = [];
    for (let k = 0; k < perSegment && t < to - 0.3; k++) {
      words.push({ text: CAPTION_WORDS[i++ % CAPTION_WORDS.length]!, start: r2(t), end: r2(t + 0.4) });
      t += 0.45;
    }
    segs.push({ id: `s${segs.length + 1}`, start: r2(start), end: words[words.length - 1]!.end, words });
    t += 0.2;
  }
  return segs;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

function motion(id: string, templateId: string, start: number, duration: number, params: Record<string, string | number | boolean> = {}): Clip {
  return { id, kind: 'motion', templateId, start, duration, params };
}

/** Landing hero: three occasion/shop scenes, then a caption showcase. */
function heroDoc(): ProjectDoc {
  const doc = emptyProjectDoc('9:16');
  doc.background = BACKDROP;
  doc.duration = 12;
  doc.tracks = [
    {
      id: 'trk-scenes',
      kind: 'motion',
      clips: [
        motion('c1', 'scene.nowruz-haftsin-greeting', 0, 3.6),
        motion('c2', 'scene.shop-price-drop', 3.6, 3.6),
        motion('c3', 'scene.yalda-greeting', 7.2, 3.2),
        motion('c4', 'motion.title', 10.4, 1.6, { title: 'با تدوین‌گر بسازید', subtitle: 'رایگان و بدون فیلترشکن' }),
      ],
    },
  ];
  return doc;
}

function posterDoc(templateId: string, kind: 'caption' | 'motion' | 'scene', duration: number): ProjectDoc {
  if (kind === 'caption') {
    const doc = emptyProjectDoc('9:16');
    doc.background = BACKDROP;
    doc.duration = 3;
    doc.captions = { styleId: templateId, segments: captions(0, 3), position: 'center', fontScale: 1.1, enabled: true };
    return doc;
  }
  return createQuickVideoDoc(templateId, { aspect: '9:16', duration: Math.min(duration, 4), ...(kind === 'motion' ? { background: BACKDROP } : {}) });
}

async function render(doc: ProjectDoc, outFile: string): Promise<void> {
  const project = compileProjectForRender(doc, {
    quality: '720p',
    watermark: false,
    resolveAsset: (id) => {
      throw new Error(`marketing media must not reference assets (${id})`);
    },
  });
  await renderCompiledProject(renderer, project, { outFile, quality: '720p', timeoutMs: 120_000 });
}

async function ffmpeg(argv: string[]): Promise<void> {
  await runChecked(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-y', ...argv]);
}

async function renderHero(): Promise<void> {
  const out = join(publicDir, 'samples', 'hero.mp4');
  if (!force && existsSync(out)) return console.log('hero: exists');
  await mkdir(dirname(out), { recursive: true });
  const tmp = join(tmpdir(), `tadv-hero-${process.pid}.mp4`);
  const t0 = Date.now();
  await render(heroDoc(), tmp);
  // Re-encode small for the web: 540x960, no audio, fast start for progressive playback. The
  // file is committed (see .gitignore), so raise the CRF until it fits MAX_MP4_BYTES.
  for (const crf of [28, 31, 34, 37]) {
    await ffmpeg(['-i', tmp, '-an', '-vf', 'scale=540:-2', '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
    if ((await stat(out)).size <= MAX_MP4_BYTES) break;
    console.log(`hero: ${((await stat(out)).size / 1048576).toFixed(1)} MB at CRF ${crf}, re-encoding smaller`);
  }
  if ((await stat(out)).size > MAX_MP4_BYTES) throw new Error(`hero.mp4 is larger than ${MAX_MP4_BYTES} bytes even at CRF 37`);
  await ffmpeg(['-ss', '1.8', '-i', tmp, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '4', join(publicDir, 'samples', 'hero.jpg')]);
  await rm(tmp, { force: true });
  console.log(`hero: ${((await stat(out)).size / 1024).toFixed(0)} KB in ${Date.now() - t0} ms`);
}

async function renderPosters(): Promise<void> {
  const dir = join(publicDir, 'templates');
  await mkdir(dir, { recursive: true });
  const index: Record<string, string> = {};
  for (const def of ALL_TEMPLATES) {
    const { id, kind, defaultDuration } = def.meta;
    const out = join(dir, `${id}.jpg`);
    index[id] = `/templates/${id}.jpg`;
    if (!force && existsSync(out)) continue;
    const tmp = join(tmpdir(), `tadv-poster-${process.pid}-${id}.mp4`);
    const doc = posterDoc(id, kind, defaultDuration);
    const at = kind === 'caption' ? 1.2 : Math.min(doc.duration * 0.62, 2.6);
    try {
      await render(doc, tmp);
      await ffmpeg(['-ss', String(at), '-i', tmp, '-frames:v', '1', '-vf', 'scale=360:-2', '-q:v', '5', out]);
      console.log(`poster: ${id}`);
    } catch (err) {
      console.error(`poster failed: ${id}`, err instanceof Error ? err.message : err);
    } finally {
      await rm(tmp, { force: true });
    }
  }
  await writeFile(join(dir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`);
}

/**
 * Social card. Rendered by Chromium (not an SVG/satori pipeline) so Persian shaping and the
 * Vazirmatn font are exactly what the site shows; the hero poster is embedded as a phone mock.
 */
async function renderOg(): Promise<void> {
  const out = join(publicDir, 'og.jpg');
  if (existsSync(out) && !force) return;
  // Inlined as data URIs: a page created with setContent cannot load file:// resources.
  const fontUrl = `data:font/woff2;base64,${(await readFile(resolve(here, '../node_modules/vazirmatn/fonts/webfonts/Vazirmatn[wght].woff2'))).toString('base64')}`;
  const posterUrl = `data:image/jpeg;base64,${(await readFile(join(publicDir, 'samples/hero.jpg'))).toString('base64')}`;
  const html = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><style>
@font-face{font-family:Vazirmatn;src:url("${fontUrl}") format("woff2");font-weight:100 900}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;font-family:Vazirmatn;font-feature-settings:"ss01";color:#fff;
background:radial-gradient(circle at 15% 85%,rgba(245,158,11,.45),transparent 45%),linear-gradient(135deg,#1d0b4a 0%,#4815af 55%,#6d28d9 100%);
display:flex;align-items:center;justify-content:space-between;padding:0 88px}
.copy{max-width:640px;display:flex;flex-direction:column;gap:22px}
.brand{display:flex;align-items:center;gap:14px;font-size:34px;font-weight:900}
.mark{width:56px;height:56px;border-radius:16px;background:#fff;display:grid;place-items:center}
.mark i{width:0;height:0;border-block:13px solid transparent;border-inline-end:20px solid #6d28d9;margin-inline-end:4px}
h1{font-size:62px;line-height:1.35;font-weight:900}
h1 b{color:#fbbf24}
p{font-size:28px;line-height:1.7;color:rgba(255,255,255,.85)}
.pills{display:flex;gap:12px;flex-wrap:wrap}
.pills span{font-size:22px;font-weight:700;padding:8px 18px;border-radius:999px;background:rgba(255,255,255,.14)}
.phone{width:290px;height:516px;border-radius:40px;border:10px solid #0f0726;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.45);transform:rotate(-4deg)}
.phone img{width:100%;height:100%;object-fit:cover;display:block}
</style></head><body>
<div class="copy"><div class="brand"><span class="mark"><i></i></span>تدوین‌گر</div>
<h1>ویدیوی فارسی <b>بی‌دردسر</b><br>و حرفه‌ای</h1>
<p>زیرنویس فارسی خودکار، قالب‌های نوروزی و تخفیف، کارگردان هوشمند</p>
<div class="pills"><span>رایگان شروع کنید</span><span>پرداخت ریالی</span><span>بدون فیلترشکن</span></div></div>
<div class="phone"><img src="${posterUrl}" alt=""></div>
</body></html>`;
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH ?? '/opt/pw-browsers/chromium' });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: out, type: 'jpeg', quality: 88 });
  } finally {
    await browser.close();
  }
  console.log(`og: ${out}`);
}

if (!only || only === 'hero') await renderHero();
if (!only || only === 'posters') await renderPosters();
if (!only || only === 'og') await renderOg();
