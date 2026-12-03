import { lintHyperframeHtml } from '@hyperframes/lint';
import { parseHTML } from 'linkedom';
import { describe, expect, it } from 'vitest';
import { ASPECTS, DEFAULT_TEXT_STYLE, DEFAULT_TRANSFORM, emptyProjectDoc, QUALITIES, type MotionClip, type ProjectDoc } from '@tadvingari/shared';
import { getTemplate, marketplaceTemplateDef, TemplateRegistry, templateLookupWith } from '@tadvingari/templates';
import {
  buildPreviewDocument,
  compileProject,
  TEXT_ANIMATION_IDS,
  WATERMARK_ELEMENT_ID,
  WATERMARK_TEXT,
  type CompileOptions,
} from '../src/index';
import { compileProjectForRender, nodeStaticResolver, previewStaticFiles, staticFiles } from '../src/node';
import { fullDoc, resolveTestAsset } from './fixtures';
import { existsSync } from 'node:fs';

const renderOpts = { quality: '720p', watermark: true, resolveAsset: resolveTestAsset } as const;

function dom(html: string) {
  return parseHTML(html).document;
}

async function lintErrors(html: string) {
  const res = await lintHyperframeHtml(html, { filePath: 'index.html' });
  return res.findings.filter((f) => f.severity === 'error');
}

describe('compileProject — structure', () => {
  it('sizes the composition for every aspect and quality', () => {
    const expected: Record<string, [number, number]> = {
      '9:16/720p': [720, 1280],
      '9:16/1080p': [1080, 1920],
      '1:1/720p': [720, 720],
      '1:1/1080p': [1080, 1080],
      '16:9/720p': [1280, 720],
      '16:9/1080p': [1920, 1080],
    };
    for (const aspect of ASPECTS) {
      for (const quality of QUALITIES) {
        const p = compileProjectForRender(fullDoc(aspect), { ...renderOpts, quality });
        const [w, h] = expected[`${aspect}/${quality}`]!;
        expect([p.width, p.height]).toEqual([w, h]);
        const d = dom(p.indexHtml);
        const stage = d.querySelector('#stage')!;
        expect(stage.getAttribute('data-width')).toBe(String(w));
        expect(stage.getAttribute('data-height')).toBe(String(h));
        expect(d.querySelector('meta[name="viewport"]')!.getAttribute('content')).toBe(`width=${w}, height=${h}`);
      }
    }
  });

  it('emits every clip kind with HyperFrames attributes', () => {
    const p = compileProjectForRender(fullDoc(), renderOpts);
    const d = dom(p.indexHtml);
    const videos = [...d.querySelectorAll('video')];
    expect(videos).toHaveLength(2);
    const main = videos.find((v) => v.getAttribute('data-start') === '0')!;
    expect(main.getAttribute('src')).toBe('assets/a1.mp4');
    expect(main.getAttribute('data-duration')).toBe('6');
    expect(main.getAttribute('data-media-start')).toBe('1');
    expect(main.getAttribute('data-volume')).toBe('0.8');
    expect(main.getAttribute('data-has-audio')).toBe('true');
    expect(main.getAttribute('data-fade-in')).toBe('0.5');
    expect(main.hasAttribute('muted')).toBe(false);
    expect(main.getAttribute('class')).toContain('clip');
    expect(main.getAttribute('style')).toContain('object-fit:cover');
    const pip = videos.find((v) => v.getAttribute('data-start') === '2')!;
    expect(pip.getAttribute('data-playback-rate')).toBe('2');
    expect(pip.hasAttribute('muted')).toBe(true); // volume 0 → silent
    expect(pip.hasAttribute('data-has-audio')).toBe(false);
    // Transform lives on the untimed wrapper, never on the <video>.
    const pipWrap = pip.parentElement!.parentElement!;
    expect(pipWrap.getAttribute('style')).toContain('translate(25%, -25%) rotate(4deg) scale(0.35)');
    expect(pipWrap.getAttribute('style')).toContain('opacity:0.9');
    expect(pipWrap.hasAttribute('data-start')).toBe(false);

    const img = d.querySelector('img.clip')!;
    expect(img.getAttribute('src')).toBe('assets/a2.jpg');
    expect(img.getAttribute('style')).toContain('object-fit:contain');

    const audio = d.querySelector('audio')!;
    expect(audio.getAttribute('src')).toBe('assets/a3.mp3');
    expect(audio.getAttribute('data-media-start')).toBe('3');
    expect(audio.getAttribute('data-volume')).toBe('0.3');
    expect(audio.getAttribute('data-fade-in')).toBe('1');
    expect(audio.getAttribute('data-fade-out')).toBe('2');

    const text = d.querySelector('.tv-text')!;
    expect(text.textContent).toContain('سلام دنیا!');
    expect(text.innerHTML).toContain('<br>');
    // The style attribute must survive the quoted font stack.
    const style = text.getAttribute('style')!;
    expect(style).toContain('font-size:48px');
    expect(style).toContain('"Vazirmatn"');
    expect(style).toContain('-webkit-text-stroke');

    expect(d.querySelector('[data-template="motion.lower-third"]')).not.toBeNull();
    const caps = d.querySelector('[data-timeline-role="captions"]')!;
    expect(caps.getAttribute('data-duration')).toBe('10');
    expect(caps.textContent).toContain('دوستان');

    expect(p.files['assets/a1.mp4']).toEqual({ copyFrom: '/media/video.mp4' });
    expect(p.files['assets/a3.mp3']).toEqual({ url: 'https://storage.example.ir/music.mp3' });
    expect(p.files['gsap.min.js']).toEqual({ copyFrom: staticFiles().gsap });
    expect(p.files['fonts/Shabnam.woff2']).toBeDefined();
    expect(p.files['fonts/Vazirmatn-Bold.woff2']).toBeDefined();
    expect(p.files['index.html']).toBe(p.indexHtml);
    expect(p.warnings).toEqual([]);
  });

  it('skips hidden tracks and silences muted tracks', () => {
    const doc = fullDoc();
    expect(compileProjectForRender(doc, renderOpts).indexHtml).not.toContain('HIDDEN-TEXT');
    doc.tracks[0]!.muted = true;
    doc.tracks[2]!.muted = true;
    const d = dom(compileProjectForRender(doc, renderOpts).indexHtml);
    const main = [...d.querySelectorAll('video')].find((v) => v.getAttribute('data-start') === '0')!;
    expect(main.hasAttribute('muted')).toBe(true);
    expect(main.hasAttribute('data-has-audio')).toBe(false);
    expect(d.querySelector('audio')).toBeNull();
    doc.tracks[0]!.hidden = true;
    const d2 = dom(compileProjectForRender(doc, renderOpts).indexHtml);
    expect(d2.querySelector('img')).toBeNull();
    expect(d2.querySelectorAll('video')).toHaveLength(1);
  });

  it('orders layers by track (z-order) and splits overlapping clips into separate lanes', () => {
    const doc = fullDoc();
    doc.tracks[3]!.clips.push({
      id: 'overlap',
      kind: 'text',
      text: 'هم‌پوشان',
      style: { ...DEFAULT_TEXT_STYLE },
      animation: 'fade',
      start: 1,
      duration: 2,
      transform: { ...DEFAULT_TRANSFORM },
    });
    const d = dom(compileProjectForRender(doc, renderOpts).indexHtml);
    const timed = [...d.querySelectorAll('#stage [data-track-index]')];
    const indices = timed.map((e) => Number(e.getAttribute('data-track-index')));
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
    // Same-lane clips never overlap in time.
    const byLane = new Map<number, [number, number][]>();
    for (const e of timed) {
      const lane = Number(e.getAttribute('data-track-index'));
      const s = Number(e.getAttribute('data-start'));
      const dur = Number(e.getAttribute('data-duration'));
      for (const [a, b] of byLane.get(lane) ?? []) expect(s >= b - 1e-6 || s + dur <= a + 1e-6).toBe(true);
      byLane.set(lane, [...(byLane.get(lane) ?? []), [s, s + dur]]);
    }
    const overlapping = timed.filter((e) => e.textContent?.includes('هم‌پوشان'))[0]!;
    const first = timed.filter((e) => e.textContent?.includes('سلام دنیا'))[0]!;
    expect(overlapping.getAttribute('data-track-index')).not.toBe(first.getAttribute('data-track-index'));
    const wm = d.getElementById(WATERMARK_ELEMENT_ID)!;
    expect(Number(wm.getAttribute('data-track-index'))).toBe(Math.max(...indices));
  });

  it('adds the watermark only when asked', () => {
    const withWm = compileProjectForRender(fullDoc(), renderOpts);
    const wm = dom(withWm.indexHtml).getElementById(WATERMARK_ELEMENT_ID)!;
    expect(wm.textContent).toContain(WATERMARK_TEXT);
    expect(wm.getAttribute('data-duration')).toBe('10');
    expect(wm.getAttribute('class')).toBe('clip');
    const without = compileProjectForRender(fullDoc(), { ...renderOpts, watermark: false });
    expect(dom(without.indexHtml).getElementById(WATERMARK_ELEMENT_ID)).toBeNull();
    expect(without.indexHtml).not.toContain('data-tadv-watermark');
  });

  it('extends the timeline to the document duration and registers it', () => {
    const doc = fullDoc();
    doc.duration = 12.5;
    const p = compileProjectForRender(doc, renderOpts);
    expect(p.durationSec).toBe(12.5);
    expect(p.indexHtml).toContain('tl.set({}, {}, 12.5);');
    expect(p.indexHtml).toContain('window.__timelines["tadvingari"] = tl;');
    // Content longer than the stored duration is never truncated.
    doc.duration = 3;
    expect(compileProjectForRender(doc, renderOpts).durationSec).toBe(10);
  });

  it('animates transitions on wrapper divs only — never a <video> element', () => {
    const doc = fullDoc();
    const p = compileProjectForRender(doc, renderOpts);
    const script = dom(p.indexHtml).querySelector('body > script')!.textContent!;
    expect(script).toContain('tl.fromTo("#fx_v0_0",{opacity:0},{opacity:1');
    expect(script).toContain('xPercent:100'); // slide-left in
    expect(script).toContain('clipPath:"inset(0% 100% 0% 0%)"'); // wipe out
    expect(script).toContain('scale:0.6'); // zoom in
    expect(script).toContain('blur('); // blur out
    expect(script).toContain('#kb_v0_1'.replace('v0_1', 'i0_1')); // ken burns on the wrapper
    for (const v of dom(p.indexHtml).querySelectorAll('video, img')) {
      expect(script).not.toContain(`"#${v.getAttribute('id')}"`);
    }
    // Every tween stays inside the composition.
    for (const m of script.matchAll(/,(\d+(?:\.\d+)?)\);/g)) expect(Number(m[1])).toBeLessThanOrEqual(10);
  });

  it('supports every text animation preset', () => {
    for (const anim of TEXT_ANIMATION_IDS) {
      const doc = emptyProjectDoc('1:1');
      doc.duration = 3;
      doc.tracks = [
        {
          id: 't',
          kind: 'text',
          clips: [{ id: 'x', kind: 'text', text: 'یک دو سه', style: { ...DEFAULT_TEXT_STYLE }, animation: anim, start: 0, duration: 3, transform: { ...DEFAULT_TRANSFORM } }],
        },
      ];
      const html = compileProjectForRender(doc, renderOpts).indexHtml;
      if (anim === 'none') expect(html).not.toContain('#tx_0_0');
      else expect(html).toContain('tx_t0_0');
      if (anim === 'typewriter' || anim === 'word-pop') expect(dom(html).querySelectorAll('.tv-w')).toHaveLength(3);
    }
  });

  it('escapes user text and sanitizes style values', () => {
    const doc = emptyProjectDoc('9:16');
    doc.duration = 2;
    doc.background = 'red;}</style><script>alert(1)</script>';
    doc.tracks = [
      {
        id: 't',
        kind: 'text',
        clips: [
          {
            id: 'x',
            kind: 'text',
            text: '<script>alert("x")</script> «سلام»',
            style: {
              ...DEFAULT_TEXT_STYLE,
              fontFamily: 'x";}body{color:red',
              color: 'red;background:url(http://evil)',
              shadow: '0 0 4px red;}</style>',
              background: 'url(http://evil.example/a.png)',
            },
            animation: 'fade',
            start: 0,
            duration: 2,
            transform: { ...DEFAULT_TRANSFORM },
          },
        ],
      },
    ];
    const p = compileProjectForRender(doc, renderOpts);
    expect(p.indexHtml).not.toContain('<script>alert');
    expect(p.indexHtml).not.toContain('evil');
    expect(p.indexHtml).not.toContain('body{color:red');
    expect(p.indexHtml).toContain('&lt;script&gt;');
    expect(p.warnings.length).toBe(0);
    const d = dom(p.indexHtml);
    expect(d.querySelectorAll('script')).toHaveLength(2); // gsap + timeline
  });

  it('fails a render with an unknown motion template instead of exporting it blank', () => {
    const doc = fullDoc();
    doc.tracks[4]!.clips[0] = { ...(doc.tracks[4]!.clips[0] as MotionClip), templateId: 'mp.bought-template' };
    expect(() => compileProjectForRender(doc, renderOpts)).toThrow(/motion clip mo1: unknown template "mp\.bought-template"/);
    // Explicit opt-out keeps the old skip-with-warning behaviour.
    const skipped = compileProjectForRender(doc, { ...renderOpts, unknownTemplates: 'skip' });
    expect(skipped.warnings).toContain('motion clip mo1: unknown template "mp.bought-template"; skipped');
  });

  it('skips unknown motion templates in the preview (with a warning) and falls back for unknown caption styles', () => {
    const doc = fullDoc();
    doc.tracks[4]!.clips[0] = { ...(doc.tracks[4]!.clips[0] as MotionClip), templateId: 'motion.nope' };
    doc.captions!.styleId = 'caption.nope';
    const p = buildPreviewDocument(doc, { quality: '720p', watermark: false, staticBaseUrl: '/hf', resolveAsset: (id) => ({ kind: 'url', url: `/media/${id}`, mime: 'video/mp4' }) });
    expect(p.warnings).toEqual([
      'motion clip mo1: unknown template "motion.nope"; skipped',
      'captions: unknown caption style "caption.nope"; using caption.classic',
    ]);
    expect(dom(p.html).querySelector('[data-template="caption.classic"], [data-timeline-role="captions"]')).not.toBeNull();
    // Unknown caption styles fall back in render mode too (captions are never silently dropped).
    const doc2 = fullDoc();
    doc2.captions!.styleId = 'caption.nope';
    expect(compileProjectForRender(doc2, renderOpts).warnings).toEqual(['captions: unknown caption style "caption.nope"; using caption.classic']);
  });

  it('renders templates from an injected lookup (e.g. marketplace templates)', () => {
    const doc = fullDoc();
    doc.tracks[4]!.clips[0] = { ...(doc.tracks[4]!.clips[0] as MotionClip), templateId: 'mp.bought-template' };
    const def = marketplaceTemplateDef({
      templateId: 'mp.bought-template',
      meta: { ...getTemplate('motion.lower-third')!.meta, id: 'x' },
      sourceHtml: '<div id="{{instanceId}}-box">قالب خریداری‌شده</div>',
    })!;
    const p = compileProjectForRender(doc, { ...renderOpts, templates: templateLookupWith([def]) });
    expect(p.warnings).toEqual([]);
    expect(p.indexHtml).toContain('قالب خریداری‌شده');
    expect(p.indexHtml).toContain('-box">');
  });

  it('uses an injected template registry', () => {
    const reg = new TemplateRegistry([
      {
        meta: {
          id: 'caption.inline',
          kind: 'caption',
          category: 'general',
          nameFa: 'آزمایشی',
          descriptionFa: '',
          tags: [],
          premium: false,
          aspects: ['9:16'],
          params: [],
          defaultDuration: 5,
        },
        render: (ctx) => ({
          html: `<div class="${ctx.instanceId}-root">${(ctx.captions?.segments ?? []).map((s) => s.words.map((w) => w.text).join(' ')).join(' | ')}</div>`,
          css: `.${ctx.instanceId}-root{position:absolute;left:0;top:0;width:100%;height:100%;}`,
          script: '',
          fonts: ['Vazirmatn'],
        }),
      },
    ]);
    const doc = fullDoc();
    doc.tracks = [];
    doc.captions!.styleId = 'caption.inline';
    const p = compileProjectForRender(doc, { ...renderOpts, templates: reg });
    expect(p.indexHtml).toContain('سلام به همه دوستان | این یک آزمایش');
  });

  it('passes captions.params to the caption style (filtered to its declared params) and keeps old docs working', () => {
    const reg = new TemplateRegistry([
      {
        meta: {
          id: 'caption.params',
          kind: 'caption',
          category: 'general',
          nameFa: 'آزمایشی',
          descriptionFa: '',
          tags: [],
          premium: false,
          aspects: ['9:16'],
          params: [
            { key: 'textColor', labelFa: 'رنگ', type: 'color', default: '#FFFFFF' },
            { key: 'maxWords', labelFa: 'کلمه', type: 'number', default: 4, min: 1, max: 8 },
            { key: 'shadow', labelFa: 'سایه', type: 'boolean', default: true },
            { key: 'mode', labelFa: 'حالت', type: 'select', default: 'a', options: [{ value: 'a', labelFa: 'الف' }, { value: 'b', labelFa: 'ب' }] },
          ],
          defaultDuration: 5,
        },
        render: (ctx) => ({
          html: `<div class="${ctx.instanceId}-root" data-params="${encodeURIComponent(JSON.stringify(ctx.params))}"></div>`,
          css: `.${ctx.instanceId}-root{position:absolute;left:0;top:0;width:100%;height:100%;}`,
          script: '',
          fonts: ['Vazirmatn'],
        }),
      },
    ]);
    const paramsOf = (html: string) => JSON.parse(decodeURIComponent(dom(html).querySelector('[data-params]')!.getAttribute('data-params')!)) as Record<string, unknown>;
    const doc = fullDoc();
    doc.tracks = [];
    doc.captions!.styleId = 'caption.params';
    // Old documents (no params) → the style's defaults.
    const old = compileProjectForRender(doc, { ...renderOpts, templates: reg });
    expect(paramsOf(old.indexHtml)).toEqual({ textColor: '#FFFFFF', maxWords: 4, shadow: true, mode: 'a' });
    expect(old.warnings).toEqual([]);

    doc.captions!.params = { textColor: '#FF0000', maxWords: 20, shadow: 'no', mode: 'b', bogus: 1 };
    const p = compileProjectForRender(doc, { ...renderOpts, templates: reg });
    expect(paramsOf(p.indexHtml)).toEqual({ textColor: '#FF0000', maxWords: 8, shadow: true, mode: 'b' });
    expect(p.warnings).toEqual([
      'captions: param "shadow" is not supported by caption style "caption.params"; ignored',
      'captions: param "bogus" is not supported by caption style "caption.params"; ignored',
    ]);

    // Built-in caption style: a params override reaches its CSS.
    const real = fullDoc();
    real.captions!.styleId = 'caption.classic';
    expect(compileProjectForRender(real, renderOpts).indexHtml).not.toContain('rgba(18, 52, 86');
    real.captions!.params = { boxColor: '#12345680' };
    expect(compileProjectForRender(real, renderOpts).indexHtml).toContain('rgba(18, 52, 86');
  });

  it('requires a static resolver in render mode and a base URL in preview mode', () => {
    const base: CompileOptions = { quality: '720p', watermark: false, mode: 'render', resolveAsset: resolveTestAsset };
    expect(() => compileProject(fullDoc(), base)).toThrow(/compileProjectForRender/);
    expect(() => compileProject(fullDoc(), { ...base, mode: 'preview' })).toThrow(/staticBaseUrl/);
    expect(() => compileProject(fullDoc(), { ...base, resolveStatic: nodeStaticResolver(), compositionId: 'bad id' })).toThrow(/compositionId/);
  });

  it('rejects invalid documents', () => {
    const doc = fullDoc() as unknown as { fps: number };
    doc.fps = 60;
    expect(() => compileProjectForRender(doc as unknown as ProjectDoc, renderOpts)).toThrow();
  });
});

describe('compileProject — cuts', () => {
  it('compiles a cut document with skipped media and remapped captions', () => {
    const doc = fullDoc();
    doc.cuts = [{ start: 3, end: 5 }];
    const p = compileProjectForRender(doc, renderOpts);
    expect(p.durationSec).toBe(8);
    const d = dom(p.indexHtml);
    const mains = [...d.querySelectorAll('video')].filter((v) => v.getAttribute('src') === 'assets/a1.mp4' && v.hasAttribute('data-has-audio'));
    expect(mains.map((v) => [v.getAttribute('data-start'), v.getAttribute('data-duration'), v.getAttribute('data-media-start')])).toEqual([
      ['0', '3', '1'],
      ['3', '1', '6'],
    ]);
    expect(p.indexHtml).toContain('tl.set({}, {}, 8);');
  });
});

describe('compileProject — preview mode', () => {
  it('loads everything by absolute URL from our origin and includes the runtime', () => {
    const preview = buildPreviewDocument(fullDoc(), {
      quality: '720p',
      watermark: true,
      staticBaseUrl: '/hf/',
      resolveAsset: (id) => ({ kind: 'url', url: `/v1/assets/${id}/file`, mime: id === 'asset-image' ? 'image/jpeg' : 'video/mp4' }),
    });
    const d = dom(preview.html);
    const scripts = [...d.querySelectorAll('head script')].map((s) => s.getAttribute('src'));
    expect(scripts).toEqual(['/hf/hyperframe.runtime.iife.js', '/hf/gsap.min.js']);
    expect(preview.html).toContain('src:url("/hf/fonts/Vazirmatn-Regular.woff2")');
    expect(d.querySelector('video')!.getAttribute('src')).toBe('/v1/assets/asset-video/file');
    expect(preview.html).not.toMatch(/https?:\/\//);
    expect(preview.project.files['gsap.min.js']).toEqual({ url: '/hf/gsap.min.js' });
  });

  it('refuses local file assets in preview mode', () => {
    expect(() =>
      buildPreviewDocument(fullDoc(), { quality: '720p', watermark: false, staticBaseUrl: '/hf', resolveAsset: resolveTestAsset }),
    ).toThrow(/must be a URL in preview mode/);
  });

  it('lists the static files the web app must serve, all present on disk', () => {
    const files = previewStaticFiles();
    expect(Object.keys(files)).toEqual(
      expect.arrayContaining(['gsap.min.js', 'hyperframe.runtime.iife.js', 'hyperframes-player.global.js', 'fonts/Vazirmatn-Regular.woff2', 'fonts/Samim.woff2']),
    );
    for (const abs of Object.values(files)) expect(existsSync(abs), abs).toBe(true);
  });
});

describe('compileProject — HyperFrames linter', () => {
  it('has zero lint errors for every aspect, with and without watermark and cuts', async () => {
    for (const aspect of ASPECTS) {
      for (const watermark of [true, false]) {
        const doc = fullDoc(aspect);
        if (watermark) doc.cuts = [{ start: 2.5, end: 4 }];
        const p = compileProjectForRender(doc, { ...renderOpts, watermark });
        const errors = await lintErrors(p.indexHtml);
        expect(errors, `${aspect} wm=${watermark}: ${JSON.stringify(errors, null, 2)}`).toEqual([]);
      }
    }
  });

  it('has zero lint errors in preview mode', async () => {
    const preview = buildPreviewDocument(fullDoc(), {
      quality: '1080p',
      watermark: false,
      staticBaseUrl: '/hf',
      resolveAsset: (id) => ({ kind: 'url', url: `/media/${id}`, mime: id === 'asset-image' ? 'image/jpeg' : 'video/mp4' }),
    });
    expect(await lintErrors(preview.html)).toEqual([]);
  });

  it('has zero lint errors for an empty document', async () => {
    const p = compileProjectForRender(emptyProjectDoc('16:9'), renderOpts);
    expect(p.durationSec).toBeGreaterThan(0);
    expect(await lintErrors(p.indexHtml)).toEqual([]);
  });
});
