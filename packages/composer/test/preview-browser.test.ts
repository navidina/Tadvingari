/*
 * Browser test of the preview contract (PREVIEW.md): the preview document and the
 * <hyperframes-player> web component run from our own origin only — runtime, GSAP, fonts and
 * media — and the composition can be seeked.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildPreviewDocument, type PreviewDocument } from '../src/index';
import { previewStaticFiles } from '../src/node';
import { fullDoc } from './fixtures';

type Pw = typeof import('playwright');

function loadPlaywright(): Pw | null {
  const require = createRequire(import.meta.url);
  for (const id of ['playwright', '/opt/node-tools/node_modules/playwright']) {
    try {
      return require(id) as Pw;
    } catch {
      /* try next */
    }
  }
  return null;
}

const pw = loadPlaywright();
const CHROMIUM = ['/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', '/opt/pw-browsers/chromium/chrome-linux64/chrome'].find((p) => existsSync(p));
const canRun = !!pw && !!CHROMIUM;

const MIME: Record<string, string> = {
  '.js': 'text/javascript',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.html': 'text/html; charset=utf-8',
};

describe.skipIf(!canRun)('preview in a real browser (own-origin runtime)', () => {
  let server: Server;
  let base = '';
  let media: string;
  let preview: PreviewDocument;
  const pages: Record<string, string> = {};

  beforeAll(async () => {
    media = mkdtempSync(join(tmpdir(), 'tadv-preview-'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x568:rate=30:duration=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(media, 'asset-video.mp4')]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=1:duration=1', '-frames:v', '1', join(media, 'asset-image.jpg')]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=12', '-c:a', 'libmp3lame', join(media, 'asset-music.mp3')]);
    const statics = previewStaticFiles();
    preview = buildPreviewDocument(fullDoc(), {
      quality: '720p',
      watermark: true,
      staticBaseUrl: '/hf',
      resolveAsset: (id) => {
        const ext = id === 'asset-image' ? '.jpg' : id === 'asset-music' ? '.mp3' : '.mp4';
        return { kind: 'url', url: `/media/${id}${ext}`, mime: MIME[ext]!.split(';')[0]! };
      },
    });
    pages['/preview.html'] = preview.html;
    pages['/editor.html'] = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
<script src="/hf/hyperframes-player.global.js"></script></head>
<body><div style="width:360px;height:640px"><hyperframes-player id="p" runtime-src="/hf/hyperframe.runtime.iife.js" style="width:100%;height:100%"></hyperframes-player></div>
<script>
window.__events = [];
var p = document.getElementById('p');
['ready','error','playbackerror'].forEach(function (n) { p.addEventListener(n, function (e) { window.__events.push({ type: n, detail: e.detail }); }); });
fetch('/preview.html').then(function (r) { return r.text(); }).then(function (html) { p.setAttribute('srcdoc', html); });
</script></body></html>`;
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      let body: Buffer | string | undefined;
      let type = 'application/octet-stream';
      if (pages[url.pathname] !== undefined) {
        body = pages[url.pathname];
        type = MIME['.html']!;
      } else if (url.pathname.startsWith('/hf/')) {
        const file = statics[url.pathname.slice(4)];
        if (file) {
          body = readFileSync(file);
          type = MIME[extname(file)] ?? type;
        }
      } else if (url.pathname.startsWith('/media/')) {
        const file = join(media, url.pathname.slice(7));
        if (!url.pathname.includes('..') && existsSync(file)) {
          body = readFileSync(file);
          type = MIME[extname(file)] ?? type;
        }
      }
      if (body === undefined) {
        res.writeHead(404).end();
        return;
      }
      const buf = typeof body === 'string' ? Buffer.from(body) : body;
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Number(range[2]) : buf.length - 1;
        res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${buf.length}`, 'content-length': end - start + 1 });
        res.end(buf.subarray(start, end + 1));
        return;
      }
      res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': buf.length });
      res.end(buf);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    rmSync(media, { recursive: true, force: true });
  });

  async function withPage<T>(fn: (page: import('playwright').Page, foreign: string[]) => Promise<T>): Promise<T> {
    const browser = await pw!.chromium.launch({ executablePath: CHROMIUM, args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
      const page = await browser.newPage();
      const foreign: string[] = [];
      page.on('request', (r) => {
        const u = r.url();
        if (!u.startsWith(base) && !u.startsWith('about:') && !u.startsWith('data:') && !u.startsWith('blob:')) foreign.push(u);
      });
      return await fn(page, foreign);
    } finally {
      await browser.close();
    }
  }

  it('runs the composition directly with the runtime, fonts and timeline from our origin', async () => {
    await withPage(async (page, foreign) => {
      await page.goto(`${base}/preview.html`);
      await page.waitForFunction(() => {
        const w = window as unknown as { __timelines?: Record<string, { duration(): number }>; __player?: unknown };
        return !!w.__timelines?.tadvingari && !!w.__player;
      }, null, { timeout: 30_000 });
      const info = await page.evaluate(async () => {
        await document.fonts.ready;
        const w = window as unknown as { __timelines: Record<string, { duration(): number; seek(t: number): void }> };
        const tl = w.__timelines.tadvingari!;
        tl.seek(0.25);
        const midFade = Number(getComputedStyle(document.getElementById('fx_v0_0')!).opacity);
        tl.seek(1.5);
        const afterFade = Number(getComputedStyle(document.getElementById('fx_v0_0')!).opacity);
        return {
          duration: tl.duration(),
          midFade,
          afterFade,
          vazir: document.fonts.check('700 48px Vazirmatn'),
          // Not on screen at this time: load it explicitly to prove the face is served.
          shabnam: (await document.fonts.load('400 40px Shabnam')).length > 0,
          hasGsap: typeof (window as unknown as { gsap?: unknown }).gsap,
        };
      });
      expect(info.duration).toBeCloseTo(preview.durationSec, 2);
      expect(info.midFade).toBeGreaterThan(0.05);
      expect(info.midFade).toBeLessThan(0.99);
      expect(info.afterFade).toBe(1);
      expect(info.vazir).toBe(true);
      expect(info.shabnam).toBe(true);
      expect(info.hasGsap).toBe('object');
      expect(foreign).toEqual([]);
    });
  }, 90_000);

  it('plays inside <hyperframes-player> without any CDN request and can seek', async () => {
    await withPage(async (page, foreign) => {
      await page.goto(`${base}/editor.html`);
      await page.waitForFunction(() => (window as unknown as { __events: { type: string }[] }).__events.length > 0, null, { timeout: 45_000 });
      const events = await page.evaluate(() => (window as unknown as { __events: { type: string; detail: unknown }[] }).__events);
      expect(events[0]!.type, JSON.stringify(events)).toBe('ready');
      const ready = events[0]!.detail as { duration: number; compositionWidth: number; compositionHeight: number };
      expect(ready.duration).toBeCloseTo(preview.durationSec, 1);
      expect([ready.compositionWidth, ready.compositionHeight]).toEqual([720, 1280]);
      const seeked = await page.evaluate(async () => {
        const p = document.getElementById('p') as unknown as { seek(t: number): void; currentTime: number };
        p.seek(7);
        await new Promise((r) => setTimeout(r, 400));
        return p.currentTime;
      });
      expect(seeked).toBeCloseTo(7, 1);
      expect(foreign).toEqual([]);
    });
  }, 90_000);
});
