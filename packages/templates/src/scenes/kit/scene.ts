import {
  ASPECTS,
  FONT_FAMILIES,
  type Aspect,
  type MotionParamValue,
  type ParamDef,
  type TemplateMeta,
} from '@tadvingari/shared';
import type { TemplateDef, TemplateOutput, TemplateRenderContext } from '../../types';
import { escapeHtml, jsLiteral } from '../../util';
import { normalizeHex, readableOn } from './color';
import { displayText } from './format';
import { createRng, type Rng } from './rand';

/** Geometry of the output frame. Templates author in "design units" where the short side = 1080. */
export interface Frame {
  aspect: Aspect;
  /** Output size in px. */
  w: number;
  h: number;
  /** px per design unit (short side / 1080). */
  s: number;
  /** Frame size in design units (1080x1920, 1080x1080 or 1920x1080). */
  W: number;
  H: number;
  portrait: boolean;
  square: boolean;
  landscape: boolean;
}

export type ByAspect<T> = { portrait: T; square: T; landscape: T };

/** Extra catalog metadata carried by scene templates. */
export interface SceneInfo {
  /** 3–4 colours that summarise the look (used for catalog cards before a preview exists). */
  swatch: string[];
  /** Colour param key → index in the brand kit palette that replaces its default. */
  brandColors: Record<string, number>;
  /** Image param keys whose values are asset ids (composer must resolve them). */
  assetParams: string[];
}

export interface SceneDef extends TemplateDef {
  scene: SceneInfo;
}

export type SceneMetaInput = Omit<TemplateMeta, 'kind' | 'aspects' | 'params'> & { aspects?: Aspect[] };

export interface SceneConfig {
  meta: SceneMetaInput;
  params: ParamDef[];
  swatch: string[];
  brandColors?: Record<string, number>;
  build(b: SceneBuilder): void;
}

type GsapVars = Record<string, string | number | boolean | Record<string, unknown> | null | undefined>;
type Target = string | readonly string[];

interface TweenItem {
  method: 'to' | 'fromTo';
  selector: string;
  from?: GsapVars;
  vars: GsapVars;
  position: number;
}

/** Number of elements matched by a comma-separated list of `.class` selectors in `html`. */
function countClassTargets(html: string, selector: string): number {
  let n = 0;
  for (const part of selector.split(',')) {
    const cls = part.trim().replace(/^\./, '');
    if (!cls) continue;
    const re = new RegExp(`class="(?:[^"]*\\s)?${cls.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s[^"]*)?"`, 'g');
    n += html.match(re)?.length ?? 0;
  }
  return Math.max(1, n);
}

const round = (n: number, digits = 3) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

/** Quote a font family for CSS, dropping characters that could escape the declaration. */
export function cssFontFamily(family: string): string {
  const clean = family.replace(/["'\\;{}<>\n\r]/g, '').trim() || 'Vazirmatn';
  return `"${clean}", "Vazirmatn", system-ui, sans-serif`;
}

/** Serialize a URL into a CSS `url("…")` that cannot break out of the string or <style>. */
export function cssUrl(url: string): string {
  const safe = url.replace(/[\\"\n\r\f]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `).replace(/</g, '\\3c ');
  return `url("${safe}")`;
}

/**
 * Per-render helper handed to a scene's `build`. Collects scoped HTML/CSS/JS and exposes typed,
 * brand-aware param access, aspect-aware layout values and GSAP tween emitters.
 */
export class SceneBuilder {
  readonly id: string;
  readonly f: Frame;
  /** Clip duration (seconds). */
  readonly D: number;
  /** Entrance time scale: choreography authored for `defaultDuration` is compressed for shorter clips. */
  readonly k: number;
  readonly rng: Rng;
  readonly fonts: { heading: string; body: string };
  private readonly html: string[] = [];
  private readonly css: string[] = [];
  /** Script items in insertion order: raw JS or structured tweens fitted to the clip at output. */
  private readonly js: (string | TweenItem)[] = [];
  private readonly defs: Map<string, ParamDef>;

  constructor(
    readonly ctx: TemplateRenderContext,
    readonly config: SceneConfig,
  ) {
    this.id = ctx.instanceId;
    const short = Math.min(ctx.width, ctx.height);
    const s = short / 1080;
    this.f = {
      aspect: ctx.aspect,
      w: ctx.width,
      h: ctx.height,
      s,
      W: round(ctx.width / s, 1),
      H: round(ctx.height / s, 1),
      portrait: ctx.height > ctx.width * 1.15,
      landscape: ctx.width > ctx.height * 1.15,
      square: Math.abs(ctx.width - ctx.height) <= Math.min(ctx.width, ctx.height) * 0.15,
    };
    this.D = Math.max(0.5, ctx.duration);
    this.k = Math.max(0.45, Math.min(1, this.D / config.meta.defaultDuration));
    this.rng = createRng(`${ctx.instanceId}:${config.meta.id}`);
    this.defs = new Map(config.params.map((p) => [p.key, p]));
    const heading = ctx.brand?.headingFontFamily || ctx.fontFamily || 'Vazirmatn';
    const body = ctx.brand?.bodyFontFamily || ctx.fontFamily || 'Vazirmatn';
    this.fonts = { heading: cssFontFamily(heading), body: cssFontFamily(body) };
  }

  // ---------------------------------------------------------------- layout

  /** Design units → px (number). */
  px(n: number): number {
    return round(n * this.f.s, 2);
  }

  /** Design units → CSS length. */
  u(n: number): string {
    return `${this.px(n)}px`;
  }

  /** Pick a value for the current aspect. */
  by<T>(values: ByAspect<T>): T {
    if (this.f.landscape) return values.landscape;
    if (this.f.portrait) return values.portrait;
    return values.square;
  }

  /** Scoped class name. */
  c(name: string): string {
    return `${this.id}-${name}`;
  }

  /** Scoped CSS selector(s) for one or more names. */
  sel(target: Target): string {
    const names = typeof target === 'string' ? [target] : target;
    return names.map((n) => `.${this.c(n)}`).join(',');
  }

  // ---------------------------------------------------------------- params

  private def(key: string): ParamDef {
    const def = this.defs.get(key);
    if (!def) throw new Error(`${this.config.meta.id}: unknown param '${key}'`);
    return def;
  }

  raw(key: string): MotionParamValue {
    const def = this.def(key);
    const v = this.ctx.params[key];
    return v === undefined || v === null ? def.default : v;
  }

  /** Display text (Persian-normalized, Persian digits). Empty string when cleared by the user. */
  text(key: string): string {
    const def = this.def(key);
    let v = displayText(this.raw(key));
    if ((def.type === 'text' || def.type === 'textarea') && def.maxLength) v = [...v].slice(0, def.maxLength).join('');
    return v;
  }

  /** HTML-escaped display text. */
  t(key: string): string {
    return escapeHtml(this.text(key));
  }

  num(key: string): number {
    const def = this.def(key);
    const fallback = typeof def.default === 'number' ? def.default : 0;
    const n = Number(this.raw(key));
    if (!Number.isFinite(n)) return fallback;
    if (def.type !== 'number') return n;
    return Math.max(def.min ?? -Infinity, Math.min(def.max ?? Infinity, n));
  }

  bool(key: string): boolean {
    const v = this.raw(key);
    if (typeof v === 'boolean') return v;
    return v === 'true' || v === 1 || v === '1';
  }

  select(key: string): string {
    const def = this.def(key);
    const v = String(this.raw(key));
    if (def.type !== 'select') return v;
    return def.options.some((o) => o.value === v) ? v : def.default;
  }

  /**
   * Colour param, brand-aware: if the param still holds its default and the brand kit has a colour
   * mapped to it, the brand colour wins; an explicit user edit always wins over the brand.
   */
  color(key: string): string {
    const def = this.def(key);
    const fallback = String(def.default);
    const value = normalizeHex(this.raw(key), fallback);
    const brandIndex = this.config.brandColors?.[key];
    const brand = this.ctx.brand?.colors;
    if (brandIndex !== undefined && brand && value === normalizeHex(fallback, fallback)) {
      const bc = brand[brandIndex];
      if (bc) return normalizeHex(bc, value);
    }
    return value;
  }

  /** Readable text colour on a background colour. */
  on(bg: string, dark = '#1a1423', light = '#ffffff'): string {
    return readableOn(bg, dark, light);
  }

  /** URL for an image param ('' when unset). */
  image(key: string): string {
    const id = String(this.raw(key) ?? '').trim();
    if (!id) return '';
    try {
      return this.ctx.resolveAsset(id) || '';
    } catch {
      return '';
    }
  }

  /** Logo URL: the template's logo param, else the brand kit logo, else ''. */
  logo(key = 'logo'): string {
    return (this.defs.has(key) ? this.image(key) : '') || this.ctx.brand?.logoUrl || '';
  }

  // ---------------------------------------------------------------- output

  add(html: string): this {
    this.html.push(html);
    return this;
  }

  style(css: string): this {
    this.css.push(css);
    return this;
  }

  script(js: string): this {
    this.js.push(js);
    return this;
  }

  // ---------------------------------------------------------------- timing

  /** Absolute timeline position of a local, choreography time (scaled by `k`). */
  at(local: number): number {
    return round(this.ctx.start + Math.min(local * this.k, Math.max(0, this.D - 0.1)));
  }

  /** Absolute position `offset` seconds before the clip end. */
  fromEnd(offset: number): number {
    return round(this.ctx.start + Math.max(0, this.D - offset));
  }

  /** Absolute clip end. */
  get end(): number {
    return round(this.ctx.start + this.D);
  }

  private scaled(vars: GsapVars, scale: boolean): GsapVars {
    if (!scale) return vars;
    const out: GsapVars = { ...vars };
    if (typeof out.duration === 'number') out.duration = round(out.duration * this.k);
    if (typeof out.stagger === 'number') out.stagger = round(out.stagger * this.k);
    return out;
  }

  /** `tl.fromTo(target, from, to, at(local))`. Durations/staggers scale with `k`. */
  fromTo(target: Target, from: GsapVars, to: GsapVars, local: number, scale = true): this {
    return this.tween('fromTo', target, from, this.scaled(to, scale), this.at(local));
  }

  /** `tl.to(target, vars, at(local))`. */
  to(target: Target, vars: GsapVars, local: number, scale = true): this {
    return this.tween('to', target, undefined, this.scaled(vars, scale), this.at(local));
  }

  /** `tl.to` at an absolute timeline position (no scaling). */
  toAbs(target: Target, vars: GsapVars, absolute: number): this {
    return this.tween('to', target, undefined, vars, absolute);
  }

  /** `tl.fromTo` at an absolute timeline position (no scaling). */
  fromToAbs(target: Target, from: GsapVars, to: GsapVars, absolute: number): this {
    return this.tween('fromTo', target, from, to, absolute);
  }

  private tween(method: 'to' | 'fromTo', target: Target, from: GsapVars | undefined, vars: GsapVars, position: number): this {
    this.js.push({ method, selector: this.sel(target), from, vars, position });
    return this;
  }

  /**
   * Ambient yoyo loop from `local` until the clip end (finite repeat count, never overshoots).
   * Use on a wrapper element that no other tween animates the same properties of.
   */
  loop(target: Target, vars: GsapVars, local: number, period: number): this {
    const startAbs = this.at(local);
    const span = this.end - startAbs;
    const cycles = Math.floor(span / period);
    if (cycles < 1) return this;
    return this.tween('to', target, undefined, { ease: 'sine.inOut', ...vars, duration: round(period), repeat: cycles - 1, yoyo: true }, startAbs);
  }

  /** Slow linear-ish drift from `local` to the clip end (Ken Burns, floating art). */
  drift(target: Target, from: GsapVars, to: GsapVars, local = 0): this {
    const startAbs = this.ctx.start + Math.min(local * this.k, this.D - 0.1);
    return this.fromToAbs(target, from, { ease: 'none', ...to, duration: round(this.end - startAbs) }, startAbs);
  }

  // ---------------------------------------------------------------- render

  /**
   * Serialize a tween, fitted to the clip: it starts no earlier than the clip start and its whole
   * active span (duration × repeats + repeat delays + stagger tail) ends by the clip end. Repeats
   * are dropped first, then durations/staggers shrink, so short clips compress instead of spilling.
   */
  private serialize(t: TweenItem, html: string): string {
    const start = this.ctx.start;
    const end = this.end;
    const pos = round(Math.min(Math.max(t.position, start), Math.max(start, end - 0.04)));
    const avail = Math.max(0.04, end - pos);
    const vars: GsapVars = { ...t.vars };
    let dur = typeof vars.duration === 'number' ? vars.duration : 0.5;
    let repeat = typeof vars.repeat === 'number' && vars.repeat > 0 ? Math.floor(vars.repeat) : 0;
    const delay = typeof vars.repeatDelay === 'number' ? vars.repeatDelay : 0;
    let stagger = typeof vars.stagger === 'number' ? vars.stagger : 0;
    const count = stagger ? countClassTargets(html, t.selector) : 1;
    const tail = () => stagger * Math.max(0, count - 1);
    const need = () => dur * (repeat + 1) + delay * repeat + tail();
    if (need() > avail + 1e-6 && repeat > 0) {
      repeat = Math.max(0, Math.floor((avail - tail() + delay) / (dur + delay)) - 1);
    }
    if (need() > avail + 1e-6) {
      const f = avail / need();
      dur *= f;
      stagger *= f;
      if (repeat) repeat = Math.max(0, Math.floor((avail - tail() + delay) / (dur + delay)) - 1);
    }
    vars.duration = round(Math.max(0.001, dur));
    if ('repeat' in vars) vars.repeat = repeat;
    if (typeof vars.stagger === 'number') vars.stagger = round(stagger);
    const tl = this.ctx.timelineVar;
    return t.method === 'fromTo'
      ? `${tl}.fromTo(${jsLiteral(t.selector)},${jsLiteral(t.from ?? {})},${jsLiteral(vars)},${pos});`
      : `${tl}.to(${jsLiteral(t.selector)},${jsLiteral(vars)},${pos});`;
  }

  output(): TemplateOutput {
    const root = this.c('root');
    const fonts = new Set<string>();
    for (const fam of [this.ctx.fontFamily, this.ctx.brand?.headingFontFamily, this.ctx.brand?.bodyFontFamily]) {
      if (fam && (FONT_FAMILIES as readonly string[]).includes(fam)) fonts.add(fam);
    }
    if (fonts.size === 0) fonts.add('Vazirmatn');
    const baseCss =
      `.${root}{position:absolute;left:0;top:0;width:${this.f.w}px;height:${this.f.h}px;overflow:hidden;direction:rtl;` +
      `font-family:${this.fonts.body};color:#fff;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}` +
      `.${root} *{box-sizing:border-box;margin:0;padding:0}` +
      `.${root} svg{display:block;width:100%;height:100%;overflow:visible}`;
    const html = `<div class="${root}" data-template="${escapeHtml(this.config.meta.id)}" dir="rtl" lang="fa">${this.html.join('')}</div>`;
    return {
      html,
      css: [baseCss, ...this.css].join('\n'),
      script: `(function(){\n${this.js.map((item) => (typeof item === 'string' ? item : this.serialize(item, html))).join('\n')}\n${this.ctx.timelineVar}.set({},{},${this.end});\n})();`,
      fonts: [...fonts],
    };
  }
}

/** Define a `kind: 'scene'` template. Aspects default to all three. */
export function defineScene(config: SceneConfig): SceneDef {
  const meta: TemplateMeta = {
    ...config.meta,
    kind: 'scene',
    aspects: config.meta.aspects ?? [...ASPECTS],
    params: config.params,
  };
  return {
    meta,
    scene: {
      swatch: config.swatch,
      brandColors: config.brandColors ?? {},
      assetParams: config.params.filter((p) => p.type === 'image').map((p) => p.key),
    },
    render(ctx) {
      const b = new SceneBuilder(ctx, config);
      config.build(b);
      return b.output();
    },
  };
}
