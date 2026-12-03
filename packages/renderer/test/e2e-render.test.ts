/*
 * Real end-to-end render: synthetic source video with silent gaps → ProjectDoc (video + text +
 * captions + silence cuts) → composer → HyperFrames CLI → mp4. Checks duration after cuts, audio,
 * frame content, cut mapping and the watermark. Set E2E_FRAMES_DIR to keep sample frames.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WATERMARK_ELEMENT_ID } from '@tadvingari/composer';
import { compileProjectForRender, writeProject } from '@tadvingari/composer/node';
import { DEFAULT_TEXT_STYLE, DEFAULT_TRANSFORM, emptyProjectDoc, type CaptionSegment, type ProjectDoc } from '@tadvingari/shared';
import { getTemplate, TemplateRegistry, type TemplateDef } from '@tadvingari/templates';
import {
  defaultHyperframesCli,
  detectSilences,
  frameDiff,
  frameStats,
  grabGrayFrame,
  HyperFramesRenderer,
  probe,
  renderCompiledProject,
  run,
  synthTestVideo,
  type GrayFrame,
  type RenderCompiledResult,
} from '../src/index';

const BROWSER =
  process.env.HYPERFRAMES_BROWSER_PATH ?? '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell';

/** Minimal caption style used only when the registry has no caption template. */
const INLINE_CAPTION: TemplateDef = {
  meta: {
    id: 'caption.test-inline',
    kind: 'caption',
    category: 'general',
    nameFa: 'زیرنویس آزمایشی',
    descriptionFa: '',
    tags: [],
    premium: false,
    aspects: ['9:16', '1:1', '16:9'],
    params: [],
    defaultDuration: 10,
  },
  render(ctx) {
    const segs = ctx.captions?.segments ?? [];
    const html = `<div class="${ctx.instanceId}-root" dir="rtl">${segs
      .map((s, i) => `<div class="${ctx.instanceId}-seg ${ctx.instanceId}-s${i}">${s.words.map((w) => w.text).join(' ')}</div>`)
      .join('')}</div>`;
    const css = `.${ctx.instanceId}-root{position:absolute;left:0;top:0;width:100%;height:100%;font-family:"Vazirmatn";}
.${ctx.instanceId}-seg{position:absolute;left:5%;right:5%;bottom:12%;text-align:center;color:#fff;font-size:${Math.round(ctx.height * 0.04)}px;font-weight:800;opacity:0;}`;
    const script = segs
      .map((s, i) => `${ctx.timelineVar}.fromTo(".${ctx.instanceId}-s${i}",{opacity:0},{opacity:1,duration:0.1,immediateRender:false},${ctx.start + s.start});${ctx.timelineVar}.to(".${ctx.instanceId}-s${i}",{opacity:0,duration:0.1},${ctx.start + s.end});`)
      .join('\n');
    return { html, css, script, fonts: ['Vazirmatn'] };
  },
};

function captionSegments(): CaptionSegment[] {
  const seg = (id: string, words: [string, number, number][]): CaptionSegment => ({
    id,
    start: words[0]![1],
    end: words[words.length - 1]![2],
    words: words.map(([text, start, end]) => ({ text, start, end })),
  });
  return [
    seg('s1', [
      ['سلام', 0.2, 0.7],
      ['به', 0.8, 1.0],
      ['همه', 1.1, 1.6],
      ['دوستان', 1.7, 2.8],
    ]),
    seg('s2', [
      ['این', 5.2, 5.6],
      ['ویدیو', 5.7, 6.2],
      ['آزمایشی', 6.3, 6.9],
    ]),
    seg('s3', [
      ['است', 8.2, 8.8],
      ['خداحافظ', 8.9, 9.8],
    ]),
  ];
}

function e2eDoc(captionStyle: string): ProjectDoc {
  const doc = emptyProjectDoc('9:16');
  doc.duration = 10;
  doc.tracks = [
    {
      id: 'video',
      kind: 'video',
      clips: [
        {
          id: 'main',
          kind: 'video',
          assetId: 'src',
          start: 0,
          duration: 10,
          mediaStart: 0,
          speed: 1,
          volume: 1,
          fit: 'cover',
          transform: { ...DEFAULT_TRANSFORM },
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
          text: 'آزمایش تدوین‌گر',
          style: { ...DEFAULT_TEXT_STYLE, background: '#7c3aedcc' },
          animation: 'slide-up',
          start: 0.3,
          duration: 9.4,
          transform: { ...DEFAULT_TRANSFORM, y: 14 },
        },
      ],
    },
  ];
  doc.captions = { styleId: captionStyle, position: 'bottom', fontScale: 1, enabled: true, segments: captionSegments() };
  doc.cuts = [
    { start: 3, end: 5 },
    { start: 7, end: 8 },
  ];
  return doc;
}

/** The source frame at `t` scaled/cropped like `object-fit: cover` into 720x1280, as gray. */
async function coverFrame(src: string, t: number): Promise<GrayFrame> {
  const res = await run('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', src, '-frames:v', '1', '-vf', 'scale=-2:1280,crop=720:1280,scale=180:320', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], {
    binaryStdout: true,
  });
  return { width: 180, height: 320, data: new Uint8Array(res.stdoutBuffer).subarray(0, 180 * 320) };
}

const canRun = existsSync(BROWSER);

describe.skipIf(!canRun)('end-to-end render (HyperFrames CLI)', () => {
  let dir: string;
  let src: string;
  let withWm: RenderCompiledResult;
  let noWm: RenderCompiledResult;
  let captionStyle: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tadv-e2e-'));
    src = join(dir, 'source.mp4');
    await synthTestVideo(src, {
      durationSec: 10,
      width: 640,
      height: 360,
      silentRanges: [
        { start: 3, end: 5 },
        { start: 7, end: 8 },
      ],
    });
    const builtin = getTemplate('caption.karaoke');
    captionStyle = builtin ? 'caption.karaoke' : INLINE_CAPTION.meta.id;
    const templates = builtin ? undefined : new TemplateRegistry([INLINE_CAPTION]);
    const compile = (watermark: boolean) =>
      compileProjectForRender(e2eDoc(captionStyle), {
        quality: '720p',
        watermark,
        resolveAsset: () => ({ kind: 'file', path: src, mime: 'video/mp4' }),
        ...(templates ? { templates } : {}),
      });
    const renderer = new HyperFramesRenderer({ browserPath: BROWSER, workers: 1 });
    const progress: number[] = [];
    // Two renders at once: unique work dirs keep them apart.
    [withWm, noWm] = await Promise.all([
      renderCompiledProject(renderer, compile(true), {
        outFile: join(dir, 'wm.mp4'),
        quality: '720p',
        workRoot: join(dir, 'work'),
        timeoutMs: 180_000,
        onProgress: (p) => progress.push(p.progress),
      }),
      renderCompiledProject(renderer, compile(false), { outFile: join(dir, 'clean.mp4'), quality: '720p', workRoot: join(dir, 'work'), timeoutMs: 180_000 }),
    ]);
    expect(progress[progress.length - 1]).toBe(100);
    const keep = process.env.E2E_FRAMES_DIR;
    if (keep) {
      mkdirSync(keep, { recursive: true });
      for (const t of [0.5, 2.5, 3.5, 5.6, 6.8]) {
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(t), '-i', withWm.outFile, '-frames:v', '1', join(keep, `wm-${t}.png`)]);
      }
    }
  }, 240_000);

  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('passes the hyperframes CLI linter with zero errors', async () => {
    const proj = join(dir, 'lint-project');
    await writeProject(compileProjectForRender(e2eDoc(captionStyle), { quality: '720p', watermark: true, resolveAsset: () => ({ kind: 'file', path: src, mime: 'video/mp4' }) }), proj);
    const res = await run(process.execPath, [defaultHyperframesCli(), 'lint', '--json'], {
      cwd: proj,
      env: new HyperFramesRenderer().childEnv(),
      timeoutMs: 60_000,
    });
    const jsonStart = res.stdout.indexOf('{');
    const report = JSON.parse(res.stdout.slice(jsonStart)) as { errorCount?: number; findings?: { severity: string; code: string }[] };
    const errors = (report.findings ?? []).filter((f) => f.severity === 'error');
    expect(errors, res.stdout).toEqual([]);
  }, 90_000);

  it('produces a 720p video whose length reflects the silence cuts', async () => {
    for (const r of [withWm, noWm]) {
      expect(r.durationSec).toBeGreaterThan(6.9);
      expect(r.durationSec).toBeLessThan(7.15);
      expect([r.width, r.height]).toEqual([720, 1280]);
      expect(r.hasAudio).toBe(true);
      expect(existsSync(r.projectDir)).toBe(false); // work dir cleaned up
    }
    const info = await probe(withWm.outFile);
    expect(info.fps).toBe(30);
    expect(info.audioCodec).toBe('aac');
  });

  it('removed the silent ranges from the audio', async () => {
    const silences = await detectSilences(withWm.outFile, { thresholdDb: -40, minSilenceSec: 0.45 });
    expect(silences).toEqual([]);
  });

  it('renders non-blank frames that follow the cut mapping', async () => {
    for (const t of [0.5, 2.5, 3.5, 5.6, 6.8]) {
      const f = await grabGrayFrame(withWm.outFile, t, { width: 180 });
      expect(frameStats(f).stddev, `frame at ${t}s`).toBeGreaterThan(15);
    }
    // Output 3.5 s = source 5.5 s (after the first 2 s cut), not source 3.5 s.
    const out = await grabGrayFrame(noWm.outFile, 3.5, { width: 180 });
    const band = { x: 0, y: 0.3, w: 1, h: 0.35 };
    const right = frameDiff(out, await coverFrame(src, 5.5), band);
    const wrong = frameDiff(out, await coverFrame(src, 3.5), band);
    expect(right).toBeLessThan(wrong);
    expect(right).toBeLessThan(25);
  });

  it('shows the watermark only on the free render', async () => {
    const a = await grabGrayFrame(withWm.outFile, 2, { width: 360 });
    const b = await grabGrayFrame(noWm.outFile, 2, { width: 360 });
    const corner = { x: 0.035, y: 0.02, w: 0.18, h: 0.032 };
    expect(frameDiff(a, b, corner)).toBeGreaterThan(6);
    expect(frameDiff(a, b, { x: 0.5, y: 0.3, w: 0.45, h: 0.3 })).toBeLessThan(3);
    expect(WATERMARK_ELEMENT_ID).toBe('tv-watermark');
  });
});
