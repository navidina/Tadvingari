import type { ParamDef, TemplateCategory, TemplateMeta } from '@tadvingari/shared';
import type { TemplateDef, TemplateOutput, TemplateRenderContext } from '../types';
import { fontStack, fontsToBundle, resolveFontFamily } from './fonts';
import { buildScript, phasesOf, rootCss, scopeOf, type Phases, type Scope } from './instance';
import { frameOf, headlineBaseFontPx, type Frame } from './layout';
import { ParamReader } from './params';

/** Everything a motion-text template needs to render one instance. */
export interface MotionEnv {
  ctx: TemplateRenderContext;
  scope: Scope;
  frame: Frame;
  p: ParamReader;
  family: string;
  stack: string;
  /** Headline base size (px) for this aspect/quality. */
  h: number;
  /** Design unit: 1 px at 1080p (min side), scaled for other qualities. */
  u: number;
  phases: Phases;
}

export interface MotionParts {
  /** Markup placed inside the instance root. */
  html: string;
  /** Template CSS (use env.scope for every selector). */
  css: string;
  /** Animation body (see `buildScript` for what is in scope). */
  script: string;
  vars?: Record<string, unknown>;
}

export interface MotionSpec {
  id: string;
  nameFa: string;
  descriptionFa: string;
  tags: string[];
  category: TemplateCategory;
  premium?: boolean;
  defaultDuration: number;
  params: ParamDef[];
  /** Entrance/exit lengths wanted (s); adapted to short clips. */
  inOut?: [number, number];
  build(env: MotionEnv): MotionParts;
}

/**
 * JS helpers for motion scripts. `at(r)` = absolute time of a moment `r` seconds into the clip,
 * clamped before the exit; `dd(r, d)` = a duration that ends by the exit; `fa(n)` formats a number
 * with Persian digits and thousands separators (for count-up animations).
 */
const MOTION_HELPERS = `
function at(r) { return T0 + Math.max(0, Math.min(r, OUT_AT - T0 - 0.01)); }
function dd(r, d) { return Math.max(0.01, Math.min(d, OUT_AT - T0 - Math.max(0, r))); }
function fa(n) {
  var s = String(Math.round(Math.abs(n))).replace(/\\B(?=(\\d{3})+(?!\\d))/g, "\u066c");
  return (n < 0 ? "-" : "") + s.replace(/[0-9]/g, function (d) { return "\u06f0\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6\u06f7\u06f8\u06f9".charAt(+d); });
}`;

export function defineMotion(spec: MotionSpec): TemplateDef {
  const meta: TemplateMeta = {
    id: spec.id,
    kind: 'motion',
    category: spec.category,
    nameFa: spec.nameFa,
    descriptionFa: spec.descriptionFa,
    tags: spec.tags,
    premium: spec.premium ?? false,
    aspects: ['9:16', '1:1', '16:9'],
    params: spec.params,
    defaultDuration: spec.defaultDuration,
  };

  function render(ctx: TemplateRenderContext): TemplateOutput {
    const scope = scopeOf(ctx);
    const frame = frameOf(ctx);
    const p = new ParamReader(meta.params, ctx.params);
    const hasFont = meta.params.some((d) => d.type === 'font' && d.key === 'font');
    const family = resolveFontFamily(hasFont ? p.font() : '', ctx.brand?.headingFontFamily ?? ctx.fontFamily);
    const stack = fontStack(family);
    const [wantIn, wantOut] = spec.inOut ?? [0.9, 0.5];
    const env: MotionEnv = {
      ctx,
      scope,
      frame,
      p,
      family,
      stack,
      h: headlineBaseFontPx(frame),
      u: frame.u,
      phases: phasesOf(ctx.duration, wantIn, wantOut),
    };
    const parts = spec.build(env);
    const html = `<div class="${scope.root} ${scope.c('motion')}" dir="rtl" lang="fa" data-template="${meta.id}">
${parts.html}
</div>`;
    const css = `${rootCss(scope, stack)}\n${parts.css}`;
    const script = buildScript(ctx, `var IN = ${env.phases.inDur}, OUT_AT = T0 + ${env.phases.outAt}, OUT = ${env.phases.outDur};${MOTION_HELPERS}\n${parts.script}`, parts.vars ?? {});
    return { html, css, script, fonts: fontsToBundle(family) };
  }

  return { meta, render };
}

/** Deterministic PRNG (mulberry32) seeded from a string — templates must never use Math.random. */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
