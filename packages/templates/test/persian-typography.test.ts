/*
 * Persian typography matrix (roadmap phase 0: «رندر ۱۰ کامپوزیشن آزمایشی با فونت‌های فارسی»).
 *
 * 1. Shaping checks in the same headless Chromium the renderer uses, for every bundled family
 *    (Vazirmatn, Shabnam, Sahel, Samim) at regular and bold weight: the woff2 loads, letters join,
 *    ZWNJ breaks the join, every glyph of ten real-world sample lines (Persian-only letters,
 *    Persian digits, «» ، ؛ ؟ ٪, mixed Persian/Latin/digits) comes from the font itself rather
 *    than a fallback, and bidi order is right-to-left with Latin and numbers kept left-to-right
 *    (phone numbers, @handles, product names and «۲۰٪» through the templates' word pipeline).
 * 2. One real HyperFrames render of the ten lines, one family per line group, checked non-blank.
 *    WRITE_CONTACT_SHEET=1 stores the frame as docs/templates/persian-typography.png.
 *
 * Skip with SKIP_RENDER=1 (also skipped when the headless browser is missing).
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { BUILTIN_FONT_FAMILIES, fontFaceCss } from '../src/lib/fonts';
import { linesToHtml } from '../src/lib/text';
import type { TemplateDef } from '../src/types';
import { BROWSER_PATH, PKG_DIR, buildProject, extractFrame, fontFile, framePixels, renderProject, stddev } from './harness';

const NO_BROWSER = !existsSync(BROWSER_PATH);
const SKIP = process.env.SKIP_RENDER === '1' || NO_BROWSER;

/** Ten sample lines covering what Iranian creators actually type. */
export const TYPOGRAPHY_SAMPLES: readonly { id: string; text: string }[] = [
  { id: 'greeting', text: 'سلام دوستان! به کانال ما خوش آمدید' },
  { id: 'zwnj', text: 'می‌خواهیم کتاب‌ها و فیلم‌های تازه را ببینیم' },
  { id: 'persian-letters', text: 'پژوهش، چگونگی، گفت‌وگو و ژرف‌نگری' },
  { id: 'persian-digits', text: 'فقط تا ۱۵ اسفند ۱۴۰۳ — ۲۰٪ تخفیف' },
  { id: 'price', text: 'قیمت: ۱٬۲۵۰٬۰۰۰ تومان' },
  { id: 'latin-mix', text: 'با Tadvingari در ۳ دقیقه ویدیو بسازید' },
  { id: 'ascii-digits', text: 'کد تخفیف NOWRUZ1404 تا 30 درصد' },
  { id: 'quotes', text: '«بهترین هدیه» را انتخاب کنید؛ آماده‌اید؟' },
  { id: 'phone', text: 'سفارش: 0912-345-6789 یا @tadvingari' },
  { id: 'arabic-forms', text: 'إن شاء الله، رمضان کریم و عید فطر مبارک' },
];

/**
 * Non-Persian glyphs a family lacks (the browser falls back to a system font for them). Shabnam has
 * no em dash: templates and captions should prefer «-» or «–» with it.
 */
const KNOWN_FALLBACK: Record<string, string[]> = { Shabnam: ['—'] };

function isPersianCritical(c: string): boolean {
  return /[\u0600-\u06ff\u00ab\u00bb]/u.test(c);
}

/** Characters that need a glyph in the font (spaces, ZWNJ and controls excluded). */
function glyphChars(text: string): string[] {
  return [...new Set([...text])].filter((c) => !/[\s‌‍‎‏]/u.test(c));
}

function run(cmd: string, args: string[], timeoutMs = 60_000): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((res) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      res({ code, stdout, stderr });
    });
  });
}

interface FamilyReport {
  family: string;
  weight: number;
  loaded: boolean;
  joinRatio: number;
  zwnjBreaksJoin: boolean;
  missing: string[];
  bidi: { rtl: boolean; latinLtr: boolean; digitsLtr: boolean; phone: boolean; handle: boolean; model: boolean; percent: boolean };
}

const WORD_CLASSES = { wordClass: 'w', ltrClass: 'l' };
/**
 * The templates' word pipeline (one inline-block span per word, LTR runs isolated). Raw text in an
 * RTL paragraph shows «0912-345-6789» as «6789-345-0912» and «@tadvingari» as «tadvingari@»; the
 * pipeline must keep both readable.
 */
const WORDS_HTML = linesToHtml('سفارش: 0912-345-6789 یا @tadvingari برای iPhone 15 Pro با ۲۰٪ تخفیف', WORD_CLASSES).html;

/** The probe page: measures with canvas and DOM ranges, prints a JSON report into #out. */
function probeHtml(): string {
  const css = fontFaceCss(BUILTIN_FONT_FAMILIES, (f) => pathToFileURL(fontFile(f.pkg, f.path)).href);
  const chars = [...new Set(TYPOGRAPHY_SAMPLES.flatMap((s) => glyphChars(s.text)))];
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><style>${css}
p{font-size:40px;white-space:nowrap;margin:0}.w{display:inline-block}.l{unicode-bidi:isolate;direction:ltr}</style></head><body><pre id="out" dir="ltr">pending</pre>
<p id="bidi">قیمت 120 هزار با Tadvingari امروز</p>
<p id="words">${WORDS_HTML}</p>
<script>
const FAMILIES = ${JSON.stringify(BUILTIN_FONT_FAMILIES)};
const WEIGHTS = [400, 700];
const CHARS = ${JSON.stringify(chars)};
const ctx = document.createElement('canvas').getContext('2d');
const width = (font, text) => { ctx.font = font; return ctx.measureText(text).width; };
function rectOf(el, needle) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const i = node.data.indexOf(needle);
    if (i < 0) continue;
    const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + needle.length);
    return r.getBoundingClientRect();
  }
  throw new Error('not found: ' + needle);
}
(async () => {
  const reports = [];
  for (const family of FAMILIES) {
    for (const weight of WEIGHTS) {
      const f = weight + ' 40px "' + family + '"';
      let loaded = false;
      try { loaded = (await document.fonts.load(f, 'سلام ۱۲۳')).length > 0; } catch (e) { loaded = false; }
      const missing = CHARS.filter((c) =>
        width(f + ', serif', c) === width(weight + ' 40px serif', c) &&
        width(f + ', monospace', c) === width(weight + ' 40px monospace', c));
      const p = document.getElementById('bidi');
      const w = document.getElementById('words');
      for (const el of [p, w]) { el.style.fontFamily = '"' + family + '"'; el.style.fontWeight = weight; }
      const at = (n) => rectOf(w, n).left;
      const price = rectOf(p, 'قیمت'), num = rectOf(p, '120'), latin = rectOf(p, 'Tadvingari'), today = rectOf(p, 'امروز');
      reports.push({
        family, weight, loaded,
        joinRatio: width(f, 'ببب') / (3 * width(f, 'ب')),
        zwnjBreaksJoin: width(f, 'می\\u200cخواهم') > width(f, 'میخواهم'),
        missing,
        bidi: { rtl: price.left > num.left && num.left > today.left, latinLtr: latin.width > 0 && latin.left > today.left, digitsLtr: rectOf(p, '12').left < rectOf(p, '20').left,
          phone: at('0912') < at('6789'), handle: at('@') < at('tadv'), model: at('iPhone') < at('15') && at('15') < at('Pro'),
          percent: at('٪') < at('۲۰') },
      });
    }
  }
  document.getElementById('out').textContent = JSON.stringify(reports);
})();
</script></body></html>`;
}

const work = mkdtempSync(join(tmpdir(), 'tadv-typography-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe.skipIf(SKIP)('Persian typography matrix', () => {
  it('every bundled family shapes Persian correctly and covers the sample glyphs', async () => {
    const page = join(work, 'probe.html');
    writeFileSync(page, probeHtml());
    const res = await run(BROWSER_PATH, [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      '--allow-file-access-from-files',
      '--virtual-time-budget=10000',
      '--dump-dom',
      pathToFileURL(page).href,
    ]);
    const m = /<pre id="out" dir="ltr">([^<]*)<\/pre>/.exec(res.stdout);
    expect(m?.[1], res.stderr.slice(-2000)).toMatch(/^\[/);
    const reports = JSON.parse(m![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as FamilyReport[];
    expect(reports).toHaveLength(BUILTIN_FONT_FAMILIES.length * 2);
    for (const r of reports) {
      const label = `${r.family} ${r.weight}`;
      expect(r.loaded, label).toBe(true);
      expect(r.joinRatio, label).toBeLessThan(0.9); // joined (medial) forms are narrower than isolated ones
      expect(r.zwnjBreaksJoin, label).toBe(true);
      // Persian script (letters, digits, ، ؛ ؟ ٪ ٬, «») must never fall back to another font.
      expect(r.missing.filter(isPersianCritical), label).toEqual([]);
      expect(r.missing, label).toEqual(KNOWN_FALLBACK[r.family] ?? []);
      expect(r.bidi, label).toEqual({ rtl: true, latinLtr: true, digitsLtr: true, phone: true, handle: true, model: true, percent: true });
    }
  }, 90_000);

  it('renders the ten sample lines in all four families with HyperFrames', async () => {
    const families = [...BUILTIN_FONT_FAMILIES];
    const def: TemplateDef = {
      meta: {
        id: 'test.persian-typography',
        kind: 'motion',
        category: 'general',
        nameFa: 'ماتریس تایپوگرافی',
        descriptionFa: '',
        tags: [],
        premium: false,
        aspects: ['9:16'],
        params: [],
        defaultDuration: 1,
      },
      render: (ctx) => {
        const size = Math.round(ctx.height * 0.026);
        const lines = TYPOGRAPHY_SAMPLES.map((s, i) => {
          const family = families[i % families.length]!;
          const words = linesToHtml(s.text, { wordClass: `${ctx.instanceId}-w`, ltrClass: `${ctx.instanceId}-l` }).html;
          return `<p style="font-family:'${family}';font-weight:${i % 2 ? 700 : 400}"><span class="${ctx.instanceId}-tag">${family}</span> ${words}</p>`;
        });
        return {
          html: `<div class="${ctx.instanceId}-box">${lines.join('')}</div>`,
          css: `.${ctx.instanceId}-box{position:absolute;inset:6% 5%;direction:rtl;color:#fff;font-size:${size}px;line-height:1.7}
.${ctx.instanceId}-box p{margin:0 0 ${Math.round(size * 0.6)}px}.${ctx.instanceId}-tag{color:#ffd27a;font-size:0.6em}
.${ctx.instanceId}-w{display:inline-block}.${ctx.instanceId}-l{unicode-bidi:isolate;direction:ltr}`,
          script: '',
          fonts: families,
        };
      },
    };
    const dir = join(work, 'render');
    buildProject(def, dir, { duration: 1 });
    const r = await renderProject(dir);
    expect(r.ok, r.output.slice(-2000)).toBe(true);
    const px = await framePixels(r.file, 0.5);
    expect(stddev(px)).toBeGreaterThan(20);
    if (process.env.WRITE_CONTACT_SHEET === '1') {
      const png = join(dir, 'frame.png');
      await extractFrame(r.file, 0.5, png);
      copyFileSync(png, resolve(PKG_DIR, '../../docs/templates/persian-typography.png'));
    }
  }, 240_000);
});
