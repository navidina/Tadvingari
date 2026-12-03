import { describe, expect, it } from 'vitest';
import { ASPECTS, defaultParams, templateMetaSchema, type CaptionSegment } from '@tadvingari/shared';
import { lintHyperframeHtml } from '@hyperframes/lint';
import { captionTemplates, getTemplate, motionTemplates } from '../src/index';
import type { TemplateDef } from '../src/types';
import { composeProject, demoSegments, makeContext } from './harness';
import { isValidEase, runTemplateScript } from './sandbox';

const ALL: TemplateDef[] = [...captionTemplates, ...motionTemplates];
const EPS = 0.002;

/** Every CSS rule selector must be scoped with the instance id. */
function unscopedSelectors(css: string, id: string): string[] {
  const bad: string[] = [];
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of noComments.matchAll(/([^{}]+)\{[^{}]*\}/g)) {
    const selectorList = m[1]!.trim();
    if (!selectorList || selectorList.startsWith('@')) continue;
    for (const sel of selectorList.split(',')) if (!sel.includes(id)) bad.push(sel.trim());
  }
  return bad;
}

const EXTERNAL_RE = /(https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}|@import|url\(\s*["']?(?!data:)[^)]*\)/i;

describe('caption & motion catalogue', () => {
  it('has 10 caption styles and 10 motion-text templates with valid, unique metadata', () => {
    expect(captionTemplates).toHaveLength(10);
    expect(motionTemplates).toHaveLength(10);
    const ids = new Set(ALL.map((d) => d.meta.id));
    expect(ids.size).toBe(20);
    for (const def of captionTemplates) expect(def.meta.kind).toBe('caption');
    for (const def of motionTemplates) expect(def.meta.kind).toBe('motion');
    for (const def of ALL) {
      const parsed = templateMetaSchema.safeParse(def.meta);
      expect(parsed.success, `${def.meta.id}: ${parsed.error?.message}`).toBe(true);
      expect(def.meta.aspects).toEqual(['9:16', '1:1', '16:9']);
      expect(def.meta.params.some((p) => p.type === 'font')).toBe(true);
      expect(/[؀-ۿ]/.test(def.meta.nameFa)).toBe(true);
      expect(getTemplate(def.meta.id)).toBe(def);
    }
  });

  it('covers the required motion kinds', () => {
    const ids = motionTemplates.map((d) => d.meta.id);
    for (const want of ['title', 'price', 'cta', 'lower-third', 'discount', 'countdown', 'list', 'quote', 'logo', 'follow']) {
      expect(ids.some((id) => id.includes(want)), want).toBe(true);
    }
  });
});

describe.each(ALL.map((d) => [d.meta.id, d] as const))('%s', (_id, def) => {
  it.each(ASPECTS.map((a) => [a]))('renders valid, scoped, offline output for %s', (aspect) => {
    const ctx = makeContext(def, { aspect, instanceId: 'm_x1', start: 2, duration: def.meta.kind === 'caption' ? 8 : def.meta.defaultDuration });
    const out = def.render(ctx);
    expect(out.html).toContain('class="m_x1-root');
    expect(out.html).toContain('dir="rtl"');
    expect(out.html).toContain('lang="fa"');
    expect(out.html).not.toMatch(/\sid="/);
    expect(unscopedSelectors(out.css, 'm_x1')).toEqual([]);
    for (const part of [out.html, out.css, out.script]) {
      expect(part).not.toMatch(EXTERNAL_RE);
      expect(part).not.toMatch(/letter-spacing/);
    }
    expect(out.script).not.toMatch(/Math\.random|Date\.now|\.play\(|\.pause\(|currentTime|visibility|setTimeout|setInterval|repeat:\s*-1/);
    expect(out.fonts).toContain('Vazirmatn');
    expect(() => new Function('tl', 'gsap', 'document', out.script)).not.toThrow();
  });

  it('only adds finite tweens inside the clip window, on real elements, with valid eases', () => {
    const start = 1.5;
    const duration = def.meta.kind === 'caption' ? 7 : def.meta.defaultDuration;
    const ctx = makeContext(def, { start, duration });
    const { tweens } = runTemplateScript(def.render(ctx));
    expect(tweens.length).toBeGreaterThan(3);
    for (const t of tweens) {
      expect(t.position, `${t.method} at ${t.position}`).toBeGreaterThanOrEqual(start - EPS);
      expect(t.position + t.span, `${t.method} ends ${t.position + t.span}`).toBeLessThanOrEqual(start + duration + EPS);
      expect(t.targets.length).toBeGreaterThan(0);
      for (const target of t.targets) expect(target, `${t.method} target`).toBeTruthy();
      expect(isValidEase(t.vars.ease), String(t.vars.ease)).toBe(true);
      expect('visibility' in t.vars).toBe(false);
      if (def.meta.id !== 'caption.typewriter') expect('display' in t.vars).toBe(false);
    }
  });

  it('declares defaults for every param and survives hostile params', () => {
    const defaults = defaultParams(def.meta);
    for (const p of def.meta.params) expect(defaults[p.key]).toBeDefined();
    const hostile: Record<string, string | number | boolean> = {};
    for (const p of def.meta.params) {
      if (p.type === 'color') hostile[p.key] = 'red;}</style><script>alert(1)</script>';
      else if (p.type === 'number') hostile[p.key] = 'NaN';
      else if (p.type === 'select') hostile[p.key] = 'nope';
      else if (p.type === 'font') hostile[p.key] = 'x";}body{color:red';
      else if (p.type === 'image') hostile[p.key] = '';
      else if (p.type === 'boolean') hostile[p.key] = 'maybe';
      else hostile[p.key] = '<img src=x onerror=alert(1)> «سلام» </script>';
    }
    const out = def.render(makeContext(def, { params: hostile, duration: 4 }));
    const all = out.html + out.css + out.script;
    expect(all).not.toContain('<script>');
    expect(all).not.toContain('<img src=x');
    expect(all).not.toContain('</script>');
    expect(out.css).not.toContain('body{color:red');
    expect(out.css).not.toContain('alert(');
    runTemplateScript(out);
  });

  it('passes the HyperFrames linter inside a minimal project', async () => {
    const { html } = composeProject(def, { duration: 4 });
    const res = await lintHyperframeHtml(html, { filePath: 'index.html' });
    const errors = res.findings.filter((f) => f.severity === 'error');
    expect(errors, JSON.stringify(errors, null, 2)).toEqual([]);
  });

  it('works with every built-in font and a very short clip', () => {
    for (const font of ['Shabnam', 'Sahel', 'Samim']) {
      const out = def.render(makeContext(def, { params: { font }, duration: 0.6 }));
      expect(out.css).toContain(`"${font}", "Vazirmatn"`);
      expect(out.fonts).toEqual([font, 'Vazirmatn']);
      const { tweens } = runTemplateScript(out);
      for (const t of tweens) expect(t.position + t.span).toBeLessThanOrEqual(0.6 + EPS);
    }
  });
});

describe('caption styles', () => {
  const segs: CaptionSegment[] = [
    {
      id: 's1',
      start: 0.2,
      end: 2.4,
      words: [
        { text: 'می‌خواهیم', start: 0.2, end: 0.6 },
        { text: 'با', start: 0.65, end: 0.8 },
        { text: 'Instagram', start: 0.85, end: 1.2 },
        { text: 'Reels', start: 1.25, end: 1.5 },
        { text: '۱۴۰۵', start: 1.55, end: 2.0 },
        { text: 'كار', start: 2.05, end: 2.4 },
      ],
    },
  ];

  it.each(captionTemplates.map((d) => [d.meta.id, d] as const))('%s keeps words whole, ZWNJ intact and LTR runs isolated', (_id, def) => {
    const out = def.render(makeContext(def, { segments: segs, duration: 4, params: { maxWords: 10 } }));
    // ZWNJ preserved inside one word span
    expect(out.html).toMatch(/>می‌خواهیم</);
    // Arabic kaf normalized to Persian
    expect(out.html).toContain('کار');
    // consecutive English words wrapped in one dir=ltr run, in spoken order
    expect(out.html).toMatch(/dir="ltr">[^]*Instagram[^]*Reels[^]*<\/span><\/span>/);
    const { document } = runTemplateScript(out);
    const words = [...document.querySelectorAll('.t_smoke1-w')].map((w) => w.textContent);
    expect(words).toEqual(['می‌خواهیم', 'با', 'Instagram', 'Reels', '۱۴۰۵', 'کار']);
  });

  it.each(captionTemplates.map((d) => [d.meta.id, d] as const))('%s honours position, font scale and highlight colour', (_id, def) => {
    const base = def.render(makeContext(def, { position: 'bottom', fontScale: 1 }));
    const top = def.render(makeContext(def, { position: 'top', fontScale: 1.5 }));
    const center = def.render(makeContext(def, { position: 'center' }));
    expect(base.css).toMatch(/-pos\{[^}]*bottom:/);
    expect(base.css).toMatch(/align-items:end/);
    expect(top.css).toMatch(/align-items:start/);
    expect(center.css).toMatch(/align-items:center/);
    const size = (css: string) => Number(/-g\{[^}]*font-size:([\d.]+)px/.exec(css)![1]);
    expect(size(top.css) / size(base.css)).toBeCloseTo(1.5, 1);
    const ctx = makeContext(def);
    ctx.captions!.highlightColor = '#00ff00';
    const out = def.render(ctx);
    expect(out.css + out.script).toContain('rgba(0, 255, 0, 1)');
  });

  it('wraps a long sentence into multiple groups that fit the safe area in every aspect', () => {
    const def = captionTemplates[0]!;
    const words = 'این یک جملهٔ بسیار طولانی است که باید در چند نمای جداگانه نمایش داده شود تا خوانا بماند و از کادر بیرون نزند'.split(' ');
    const seg: CaptionSegment = { id: 'l', start: 0, end: words.length * 0.3, words: words.map((w, i) => ({ text: w, start: i * 0.3, end: i * 0.3 + 0.25 })) };
    for (const aspect of ASPECTS) {
      const out = def.render(makeContext(def, { aspect, segments: [seg], duration: 10 }));
      const groups = out.html.match(/class="t_smoke1-g"/g) ?? [];
      expect(groups.length).toBeGreaterThan(3);
      const { tweens } = runTemplateScript(out);
      expect(tweens.length).toBeGreaterThan(words.length);
    }
  });

  it('renders sample captions when no transcript is attached (gallery preview)', () => {
    const def = captionTemplates[0]!;
    const ctx = makeContext(def);
    delete ctx.captions;
    const out = def.render(ctx);
    expect(out.html).toContain('سلام');
  });

  it('handles empty segments', () => {
    for (const def of captionTemplates) {
      const out = def.render(makeContext(def, { segments: [] }));
      expect(out.html).not.toContain('-g"');
      expect(runTemplateScript(out).tweens).toEqual([]);
    }
  });

  it.each(captionTemplates.map((d) => [d.meta.id, d] as const))(
    '%s shrinks a group with an over-long word to an absolute px size (not em of the unsized parent)',
    (_id, def) => {
      const seg: CaptionSegment = {
        id: 'fit',
        start: 0,
        end: 2,
        words: [
          { text: 'اینستاگرام‌های‌تکنولوژیکی', start: 0, end: 0.8 },
          { text: 'Instagram', start: 0.9, end: 1.6 },
        ],
      };
      const out = def.render(makeContext(def, { quality: '1080p', fontScale: 2, segments: [seg], duration: 3 }));
      const basePx = Number(/-g\{[^}]*font-size:([\d.]+)px/.exec(out.css)![1]);
      const inline = [...out.html.matchAll(/class="t_smoke1-g"[^>]*style="font-size:([^"]+)"/g)].map((m) => m[1]!);
      expect(inline.length).toBeGreaterThan(0);
      for (const v of inline) {
        expect(v).not.toMatch(/em$/);
        const m = /^([\d.]+)px$/.exec(v);
        expect(m, v).not.toBeNull();
        const size = Number(m![1]);
        expect(size).toBeLessThan(basePx);
        // never collapses towards the 16px browser default
        expect(size).toBeGreaterThan(basePx * 0.25);
        expect(size).toBeGreaterThan(40);
      }
    },
  );

  it.each(captionTemplates.map((d) => [d.meta.id, d] as const))('%s lays out a Persian group starting with an English word RTL', (_id, def) => {
    const seg: CaptionSegment = {
      id: 'mix',
      start: 0,
      end: 2,
      words: [
        { text: 'Instagram', start: 0, end: 0.4 },
        { text: 'رو', start: 0.45, end: 0.7 },
        { text: 'باز', start: 0.75, end: 1 },
        { text: 'کنید', start: 1.05, end: 1.4 },
      ],
    };
    const en: CaptionSegment = {
      id: 'en',
      start: 2,
      end: 3.5,
      words: [
        { text: 'Hello', start: 2.6, end: 3 },
        { text: 'world', start: 3.05, end: 3.4 },
      ],
    };
    const out = def.render(makeContext(def, { segments: [seg, en], duration: 4, params: { maxWords: 10 } }));
    const dirs = [...out.html.matchAll(/class="t_smoke1-g" dir="(\w+)"/g)].map((m) => m[1]);
    expect(dirs).toEqual(['rtl', 'ltr']);
  });

  it('demo segments are well-formed', () => {
    for (const s of demoSegments()) for (const w of s.words) expect(w.end).toBeGreaterThan(w.start);
  });
});

describe('motion templates', () => {
  it('price tag formats prices with Persian digits and separators and counts down', () => {
    const def = getTemplate('motion.price-tag')!;
    const out = def.render(makeContext(def, { params: { oldPrice: '1,250,000', newPrice: '890000' } }));
    expect(out.html).toContain('۱٬۲۵۰٬۰۰۰');
    expect(out.html).toContain('۸۹۰٬۰۰۰');
    const { document, callbacks } = runTemplateScript(out);
    expect(callbacks).toBeGreaterThan(0);
    // The fake timeline calls onUpdate once at the tween's start value.
    expect(document.querySelector('.t_smoke1-num')!.textContent).toBe('۱٬۲۵۰٬۰۰۰');
    const text = def.render(makeContext(def, { params: { newPrice: 'تماس بگیرید', oldPrice: '' } }));
    expect(text.html).toContain('تماس بگیرید');
    expect(text.html).not.toContain('-old');
  });

  it('discount badge shows the percentage in Persian digits', () => {
    const def = getTemplate('motion.discount-badge')!;
    const out = def.render(makeContext(def, { params: { percent: 35 } }));
    expect(out.script).toContain('"percent":35');
    expect(out.html).toContain('۳۵');
    expect(out.html).toContain('٪');
  });

  it('countdown renders one Persian digit per step', () => {
    const def = getTemplate('motion.countdown')!;
    const out = def.render(makeContext(def, { params: { from: 5 } }));
    for (const d of ['۵', '۴', '۳', '۲', '۱']) expect(out.html).toContain(`>${d}<`);
  });

  it('list renders one row per line (max 6)', () => {
    const def = getTemplate('motion.list')!;
    const out = def.render(makeContext(def, { params: { items: 'الف\nب\n\nج\nد\nه\nو\nز\nح', marker: 'number' } }));
    expect(out.html.match(/-item"/g)).toHaveLength(6);
    expect(out.html).toContain('<b>۶</b>');
  });

  it('logo reveal uses the asset resolver, then the brand logo, then a monogram', () => {
    const def = getTemplate('motion.logo-reveal')!;
    const withAsset = def.render(makeContext(def, { params: { logo: 'asset_1' } }));
    expect(withAsset.html).toContain('src="assets/asset_1"');
    const ctx = makeContext(def);
    ctx.brand = { colors: [], logoUrl: 'brand/logo.png' };
    expect(def.render(ctx).html).toContain('src="brand/logo.png"');
    ctx.brand = { colors: [], logoUrl: 'javascript:alert(1)' };
    const mono = def.render(ctx).html;
    expect(mono).not.toContain('javascript:');
    expect(mono).toContain('-mono');
  });

  it('follow CTA keeps the handle left-to-right and is deterministic', () => {
    const def = getTemplate('motion.follow-cta')!;
    const a = def.render(makeContext(def));
    const b = def.render(makeContext(def));
    expect(a).toEqual(b);
    expect(a.html).toMatch(/dir="ltr">@your\.page</);
  });

  it('two instances of the same template do not share selectors', () => {
    const def = getTemplate('motion.title')!;
    const a = def.render(makeContext(def, { instanceId: 'm_a' }));
    const b = def.render(makeContext(def, { instanceId: 'm_b' }));
    expect(a.css).not.toContain('m_b');
    expect(b.css).not.toContain('m_a');
    expect(b.script).toContain('.m_b-root');
  });

  it('rejects unsafe instance ids and timeline variables', () => {
    const def = getTemplate('motion.title')!;
    expect(() => def.render(makeContext(def, { instanceId: 'a b' }))).toThrow(/instanceId/);
    const ctx = makeContext(def);
    ctx.timelineVar = 'tl;alert(1)';
    expect(() => def.render(ctx)).toThrow(/timelineVar/);
  });
});
