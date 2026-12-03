import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { lintHyperframeHtml } from '@hyperframes/lint';
import { ASPECTS, aspectSize, defaultParams, templateMetaSchema, type Aspect, type MotionParamValue } from '@tadvingari/shared';
import { getTemplate, sceneTemplates, type TemplateBrand, type TemplateOutput, type TemplateRenderContext } from '../src/index';
import type { SceneDef } from '../src/scenes/index';
import { alpha, contrast, mix, normalizeHex, readableOn } from '../src/scenes/kit/color';
import { displayText, fitFontSize, formatPercent, formatPrice } from '../src/scenes/kit/format';
import { createRng, hashString } from '../src/scenes/kit/rand';

const EPS = 0.02;
const EXTERNAL_RE = /(https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}|@import|url\(\s*(?!["']?(?:data:|#))[^)]*\)/i;
const VALID_EASE = /^(none|linear|(power[0-4]|sine|expo|circ|quad|cubic|quart|quint|strong)\.(in|out|inOut)|(back|elastic|bounce)\.(in|out|inOut)(\([\d.,\s]*\))?|steps\(\d+\))$/;

function ctx(def: SceneDef, over: Partial<TemplateRenderContext> & { aspect?: Aspect } = {}): TemplateRenderContext {
  const aspect = over.aspect ?? '9:16';
  const { width, height } = aspectSize(aspect, '720p');
  return {
    instanceId: 'm_t1',
    params: { ...defaultParams(def.meta), ...(over.params ?? {}) },
    aspect,
    quality: '720p',
    width,
    height,
    start: 1.5,
    duration: def.meta.defaultDuration,
    timelineVar: 'tl',
    fontFamily: 'Vazirmatn',
    resolveAsset: (id) => (id ? `assets/${id}.png` : ''),
    ...over,
  };
}

interface Tween {
  method: string;
  target: string;
  vars: Record<string, unknown>;
  position: number;
  span: number;
}

/** Run a scene script against a recording timeline; returns every tween with its time span. */
function record(out: TemplateOutput, timelineVar = 'tl'): Tween[] {
  const { document } = parseHTML(`<!doctype html><html><body>${out.html}</body></html>`);
  const count = (t: unknown) => (typeof t === 'string' ? document.querySelectorAll(t).length : Array.isArray(t) ? t.length : 1);
  const tweens: Tween[] = [];
  const add = (method: string, target: unknown, vars: Record<string, unknown>, position: unknown) => {
    if (typeof position !== 'number' || !Number.isFinite(position)) throw new Error(`${method}: bad position ${String(position)}`);
    const repeat = typeof vars.repeat === 'number' ? vars.repeat : 0;
    if (repeat < 0) throw new Error('infinite repeat');
    const duration = method === 'set' ? 0 : typeof vars.duration === 'number' ? vars.duration : 0.5;
    const stagger = typeof vars.stagger === 'number' ? vars.stagger : 0;
    tweens.push({ method, target: String(target), vars, position, span: duration * (repeat + 1) + stagger * Math.max(0, count(target) - 1) });
    return tl;
  };
  const tl = {
    to: (t: unknown, v: Record<string, unknown>, p: unknown) => add('to', t, v, p),
    set: (t: unknown, v: Record<string, unknown>, p: unknown) => add('set', t, v, p),
    fromTo: (t: unknown, _f: Record<string, unknown>, v: Record<string, unknown>, p: unknown) => add('fromTo', t, v, p),
    from: () => {
      throw new Error('scenes use fromTo for entrances');
    },
  };
  new Function(timelineVar, 'gsap', out.script)(tl, { timeline: () => tl });
  return tweens;
}

const byOccasion = (o: string) => sceneTemplates.filter((d) => d.meta.occasion === o);
const byCategory = (c: string) => sceneTemplates.filter((d) => d.meta.category === c && !d.meta.occasion);

describe('scene catalog coverage', () => {
  it('has the required Nowruz, seasonal and category templates', () => {
    expect(byOccasion('nowruz').length).toBeGreaterThanOrEqual(5);
    expect(byOccasion('yalda').length).toBeGreaterThanOrEqual(2);
    expect(byOccasion('black_friday').length).toBeGreaterThanOrEqual(2);
    expect(byOccasion('school_reopening').length).toBeGreaterThanOrEqual(2);
    expect(byOccasion('ramadan').length + byOccasion('eid_fitr').length).toBeGreaterThanOrEqual(1);
    expect(byCategory('shop').length).toBeGreaterThanOrEqual(4);
    expect(byCategory('education').length).toBeGreaterThanOrEqual(4);
    expect(byCategory('general').length).toBeGreaterThanOrEqual(3);
    expect(byCategory('shop').length + byCategory('education').length + byCategory('general').length).toBeGreaterThanOrEqual(12);
    for (const id of ['scene.shop-product-showcase', 'scene.shop-new-arrival', 'scene.shop-price-drop', 'scene.shop-unboxing-intro', 'scene.edu-lesson-title', 'scene.edu-tip-card', 'scene.edu-step-list', 'scene.edu-quiz', 'scene.general-intro', 'scene.general-outro', 'scene.general-quote']) {
      expect(getTemplate(id), id).toBeDefined();
    }
  });

  it('has unique ids and valid Persian metadata', () => {
    const ids = sceneTemplates.map((d) => d.meta.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const def of sceneTemplates) {
      expect(templateMetaSchema.safeParse(def.meta).success, def.meta.id).toBe(true);
      expect(def.meta.kind).toBe('scene');
      expect(def.meta.id.startsWith('scene.')).toBe(true);
      expect([...def.meta.aspects].sort()).toEqual([...ASPECTS].sort());
      expect(def.meta.nameFa).toMatch(/[؀-ۿ]/);
      expect(def.meta.descriptionFa).toMatch(/[؀-ۿ]/);
      expect(def.meta.tags.length).toBeGreaterThanOrEqual(4);
      expect(def.scene.swatch.length).toBeGreaterThanOrEqual(3);
      for (const p of def.meta.params) {
        expect(p.labelFa, `${def.meta.id}.${p.key}`).toMatch(/[؀-ۿ]/);
        if (p.type === 'text' || p.type === 'textarea') expect(typeof p.default).toBe('string');
        if (p.type === 'color') expect(p.default).toMatch(/^#[0-9a-f]{6}$/i);
      }
      // Default Persian text params never ship ASCII digits (handles and codes are Latin by nature).
      for (const p of def.meta.params) {
        if ((p.type === 'text' || p.type === 'textarea') && !/handle|code/.test(p.key)) expect(p.default, `${def.meta.id}.${p.key}`).not.toMatch(/[0-9]/);
      }
      expect(def.scene.assetParams).toEqual(def.meta.params.filter((p) => p.type === 'image').map((p) => p.key));
      for (const key of Object.keys(def.scene.brandColors)) expect(def.meta.params.find((p) => p.key === key)?.type, `${def.meta.id}.${key}`).toBe('color');
    }
  });
});

describe.each(sceneTemplates.map((d) => [d.meta.id, d] as const))('%s', (_id, def) => {
  it.each(ASPECTS)('renders a scoped, self-contained, valid timeline at %s', (aspect) => {
    const c = ctx(def, { aspect });
    const out = def.render(c);
    expect(out.html.length).toBeGreaterThan(200);
    expect(out.fonts).toContain('Vazirmatn');
    // No network: no external URLs, imports or non-data url() in any fragment.
    expect(EXTERNAL_RE.test((out.html + out.css + out.script).replaceAll('http://www.w3.org/2000/svg', ''))).toBe(false);
    // Root is RTL Persian and carries the template id.
    const { document } = parseHTML(`<!doctype html><html><body>${out.html}</body></html>`);
    const root = document.querySelector('.m_t1-root');
    expect(root?.getAttribute('dir')).toBe('rtl');
    expect(root?.getAttribute('data-template')).toBe(def.meta.id);
    // Every class and CSS selector is scoped with the instance id.
    for (const el of document.querySelectorAll('[class]')) {
      for (const cls of String(el.getAttribute('class')).split(/\s+/).filter(Boolean)) {
        if (el.closest('svg') && !cls.startsWith('m_t1')) continue;
        expect(cls.startsWith('m_t1-'), `${cls}`).toBe(true);
      }
    }
    const selectors = out.css.replace(/@keyframes[^{]+\{([^{}]*\{[^}]*\})*\s*\}/g, '').match(/(^|\})\s*([^{}@]+)\{/g) ?? [];
    for (const raw of selectors) {
      const sel = raw.replace(/^\}?\s*/, '').replace(/\{$/, '');
      for (const part of sel.split(',')) expect(part.trim(), part).toMatch(/^\.m_t1-/);
    }
    // Every tween targets elements that exist, uses known eases, finite repeats and stays inside the clip.
    const tweens = record(out);
    expect(tweens.length).toBeGreaterThan(3);
    for (const t of tweens) {
      if (t.target !== '[object Object]') expect(document.querySelectorAll(t.target).length, t.target).toBeGreaterThan(0);
      expect(t.vars.ease === undefined || VALID_EASE.test(String(t.vars.ease)), String(t.vars.ease)).toBe(true);
      expect(t.position).toBeGreaterThanOrEqual(c.start - EPS);
      expect(t.position + t.span, `${t.target} @${t.position}+${t.span}`).toBeLessThanOrEqual(c.start + c.duration + EPS);
      expect('visibility' in t.vars || 'display' in t.vars).toBe(false);
    }
    // The script extends the timeline to the clip end so trailing holds are kept.
    expect(tweens.some((t) => t.method === 'set' && Math.abs(t.position - (c.start + c.duration)) < EPS)).toBe(true);
  });

  it('is deterministic and keeps two instances apart', () => {
    const a1 = def.render(ctx(def, { instanceId: 'm_a' }));
    const a2 = def.render(ctx(def, { instanceId: 'm_a' }));
    expect(a2).toEqual(a1);
    const b = def.render(ctx(def, { instanceId: 'm_b' }));
    expect(b.html).not.toContain('m_a-');
    expect(b.css).not.toContain('m_a-');
    expect(b.script).not.toContain('m_a-');
  });

  it('compresses into short clips and stretches into long ones', () => {
    for (const duration of [2, 20]) {
      const c = ctx(def, { duration, start: 0 });
      for (const t of record(def.render(c))) expect(t.position + t.span, `${duration}s ${t.target}`).toBeLessThanOrEqual(duration + EPS);
    }
  });

  it('escapes hostile text params', () => {
    const hostile: Record<string, MotionParamValue> = {};
    for (const p of def.meta.params) if (p.type === 'text' || p.type === 'textarea') hostile[p.key] = `</div><script>alert(1)</script><img src=x onerror=alert(2)>"'`;
    const out = def.render(ctx(def, { params: hostile }));
    const all = out.html + out.css + out.script;
    expect(all).not.toContain('<script>');
    expect(all).not.toContain('<img src=x');
    expect(all).not.toContain('</script>');
    record(out);
  });

  it('survives empty optional texts and odd colour values', () => {
    const params: Record<string, MotionParamValue> = {};
    for (const p of def.meta.params) {
      if (p.type === 'text' || p.type === 'textarea') params[p.key] = '';
      if (p.type === 'color') params[p.key] = 'not-a-color;}body{color:red';
    }
    const out = def.render(ctx(def, { params }));
    expect(out.css).not.toContain('body{color:red');
    record(out);
  });

  it('passes the HyperFrames linter inside a minimal project', async () => {
    const c = ctx(def, { start: 0 });
    const out = def.render(c);
    const html = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="UTF-8"/><script src="gsap.min.js"></script><style>@font-face{font-family:"Vazirmatn";src:url(fonts/vazirmatn.woff2) format("woff2");font-weight:100 900}${out.css}</style></head><body>
<div id="stage" data-composition-id="scene-test" data-start="0" data-width="${c.width}" data-height="${c.height}">
<div id="m1" class="clip" data-start="0" data-duration="${c.duration}" data-track-index="0">${out.html}</div></div>
<script>var tl = gsap.timeline({ paused: true });${out.script}window.__timelines = window.__timelines || {};window.__timelines["scene-test"] = tl;</script></body></html>`;
    const res = await lintHyperframeHtml(html, { filePath: 'index.html' });
    const errors = res.findings.filter((f) => f.severity === 'error');
    expect(errors, JSON.stringify(errors, null, 2)).toEqual([]);
  });
});

describe('brand kit and assets', () => {
  const brand: TemplateBrand = { colors: ['#123456', '#abcdef', '#fedcba'], logoUrl: 'assets/brand-logo.png' };

  it('maps brand colours onto default colour params, but never over an explicit edit', () => {
    const palette: TemplateBrand = { colors: ['#123456', '#abcdef', '#fedcba'] };
    let mapped = 0;
    for (const def of sceneTemplates) {
      const keys = Object.keys(def.scene.brandColors);
      if (!keys.length) continue;
      mapped++;
      // The palette changes a default-coloured render…
      expect(def.render(ctx(def, { brand: palette })).css, def.meta.id).not.toBe(def.render(ctx(def)).css);
      // …but explicit colour edits win over the brand palette.
      const explicit = Object.fromEntries(keys.map((k) => [k, '#0a0b0c']));
      expect(def.render(ctx(def, { brand: palette, params: explicit })).css, def.meta.id).toBe(def.render(ctx(def, { params: explicit })).css);
    }
    expect(mapped).toBeGreaterThanOrEqual(20);
  });

  it('uses the brand logo when the logo param is empty and the param when set', () => {
    const withLogo = sceneTemplates.filter((d) => d.meta.params.some((p) => p.key === 'logo'));
    expect(withLogo.length).toBeGreaterThanOrEqual(3);
    for (const def of withLogo) {
      expect(def.render(ctx(def, { brand })).css, def.meta.id).toContain('assets/brand-logo.png');
      expect(def.render(ctx(def, { brand, params: { logo: 'own' } })).css, def.meta.id).toContain('assets/own.png');
    }
  });

  it('places product images from asset params', () => {
    const withImage = sceneTemplates.filter((d) => d.scene.assetParams.includes('productImage'));
    expect(withImage.length).toBeGreaterThanOrEqual(3);
    for (const def of withImage) {
      const out = def.render(ctx(def, { params: { productImage: 'p1' } }));
      expect(out.css, def.meta.id).toContain('url("assets/p1.png")');
    }
  });

  it('uses brand heading fonts only when they are built-in', () => {
    const def = getTemplate('scene.general-quote') as SceneDef;
    expect(def.render(ctx(def, { brand: { colors: [], headingFontFamily: 'Shabnam' } })).fonts).toContain('Shabnam');
    const other = def.render(ctx(def, { brand: { colors: [], headingFontFamily: 'Comic Sans' } }));
    expect(other.fonts).toEqual(['Vazirmatn']);
  });
});

describe('Persian digits and prices', () => {
  it('formats prices, percents and texts with Persian digits', () => {
    expect(formatPrice('1690000')).toBe('۱٬۶۹۰٬۰۰۰');
    expect(formatPrice('۲,۴۵۰,۰۰۰')).toBe('۲٬۴۵۰٬۰۰۰');
    expect(formatPrice('۴۹۰ هزار')).toBe('۴۹۰ هزار');
    expect(formatPrice('')).toBe('');
    expect(formatPercent(30)).toBe('۳۰٪');
    expect(formatPercent('0')).toBe('');
    expect(formatPercent(250)).toBe('۹۹٪');
    expect(displayText('درس 3 كتاب')).toBe('درس ۳ کتاب');
  });

  it('renders prices in Persian digits inside the scene', () => {
    const def = getTemplate('scene.shop-price-drop') as SceneDef;
    const out = def.render(ctx(def, { params: { oldPrice: '2450000', newPrice: '1690000', currency: 'toman' } }));
    expect(out.html).toContain('۱٬۶۹۰٬۰۰۰');
    expect(out.html).toContain('۲٬۴۵۰٬۰۰۰');
    expect(out.html).toContain('تومان');
    expect(out.html).not.toMatch(/1690000|2450000/);
  });

  it('numbers steps and countdowns with Persian digits', () => {
    const steps = getTemplate('scene.edu-step-list') as SceneDef;
    expect(steps.render(ctx(steps)).html).toMatch(/>۱<[\s\S]*>۲<[\s\S]*>۳<[\s\S]*>۴</);
    const quiz = getTemplate('scene.edu-quiz') as SceneDef;
    const html = quiz.render(ctx(quiz, { params: { timer: 3 } })).html;
    expect(html).toContain('>۳<');
    expect(html).not.toMatch(/>[0-9]</);
  });

  it('drops empty steps and quiz options', () => {
    const steps = getTemplate('scene.edu-step-list') as SceneDef;
    const html = steps.render(ctx(steps, { params: { step3: '', step4: '' } })).html;
    expect(html).toContain('>۲<');
    expect(html).not.toContain('>۳<');
    const quiz = getTemplate('scene.edu-quiz') as SceneDef;
    const q = quiz.render(ctx(quiz, { params: { option4: '' } })).html;
    expect(q.match(/m_t1-opt m_t1-opt\d/g)?.length).toBe(3);
  });
});

describe('scene kit utilities', () => {
  it('fits font sizes to the box and prefers fewer lines', () => {
    const short = fitFontSize('نوروز', { boxWidth: 900, max: 150, min: 40 });
    expect(short).toBe(150);
    const long = fitFontSize('این یک عنوان بسیار بلند است که باید کوچک شود تا در کادر جا شود', { boxWidth: 600, max: 150, min: 40, maxLines: 2 });
    expect(long).toBeLessThan(150);
    expect(long).toBeGreaterThanOrEqual(40);
    expect(fitFontSize('', { boxWidth: 100, max: 80, min: 20 })).toBe(80);
  });

  it('computes colours and readable text', () => {
    expect(normalizeHex('#ABC', '#000000')).toBe('#aabbcc');
    expect(normalizeHex('red', '#112233')).toBe('#112233');
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(alpha('#ff0000', 0.5)).toBe('rgba(255,0,0,0.5)');
    expect(readableOn('#ffffff')).not.toBe('#ffffff');
    expect(readableOn('#000000')).toBe('#ffffff');
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
  });

  it('has a deterministic seeded RNG', () => {
    expect(hashString('abc')).toBe(hashString('abc'));
    expect(hashString('abc')).not.toBe(hashString('abd'));
    const a = createRng('m_1scene.x');
    const b = createRng('m_1scene.x');
    const xs = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(xs);
    for (const x of xs) expect(x).toBeGreaterThanOrEqual(0);
    expect(createRng('s').int(3, 3)).toBe(3);
    expect(createRng('other').next()).not.toBe(xs[0]);
  });
});
