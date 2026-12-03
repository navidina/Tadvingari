import type { TemplateRenderContext } from '../types';
import { jsLiteral } from '../util';
import { round } from './css';

const INSTANCE_ID_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const TIMELINE_VAR_RE = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

/**
 * Scoping helpers for one template instance. Every class name is prefixed with the instance id
 * so several instances (and several templates) coexist in one composition. Templates never emit
 * element ids, so they cannot clash with the composer's container ids.
 */
export interface Scope {
  id: string;
  /** Class name `${id}-${name}`. */
  c(name: string): string;
  /** Class selector `.${id}-${name}`. */
  s(name: string): string;
  /** Class name of the instance root element. */
  root: string;
}

export function scopeOf(ctx: Pick<TemplateRenderContext, 'instanceId' | 'timelineVar'>): Scope {
  if (!INSTANCE_ID_RE.test(ctx.instanceId)) throw new Error(`invalid instanceId: ${ctx.instanceId}`);
  if (!TIMELINE_VAR_RE.test(ctx.timelineVar)) throw new Error(`invalid timelineVar: ${ctx.timelineVar}`);
  const id = ctx.instanceId;
  return {
    id,
    c: (name) => `${id}-${name}`,
    s: (name) => `.${id}-${name}`,
    root: `${id}-root`,
  };
}

/**
 * Wrap template animation code in an IIFE. Inside `body` these are available:
 * - `tl`   the composition timeline (ctx.timelineVar), `gsap` the global GSAP
 * - `root` the instance root element; `q(name)` / `qa(name)` query scoped classes
 * - `T0`   clip start (s) on the timeline, `DUR` clip duration (s), `END` = T0 + DUR
 * - `V`    the JSON-serialised `vars`
 * The script only adds tweens to `tl`: it never controls media, visibility or clip lifecycle.
 */
export function buildScript(
  ctx: Pick<TemplateRenderContext, 'instanceId' | 'timelineVar' | 'start' | 'duration'>,
  body: string,
  vars: Record<string, unknown> = {},
): string {
  const scope = scopeOf(ctx);
  return `(function (tl, gsap) {
  if (!tl || !gsap) return;
  var root = document.querySelector(${jsLiteral(`.${scope.root}`)});
  if (!root) return;
  var P = ${jsLiteral(`${scope.id}-`)};
  function q(n) { return root.querySelector("." + P + n); }
  function qa(n) { return Array.prototype.slice.call(root.querySelectorAll("." + P + n)); }
  var T0 = ${round(ctx.start)}, DUR = ${round(ctx.duration)}, END = ${round(ctx.start + ctx.duration)};
  var V = ${jsLiteral(vars)};
${body}
})(typeof ${ctx.timelineVar.split('.')[0]} !== "undefined" ? ${ctx.timelineVar} : null, typeof gsap !== "undefined" ? gsap : null);`;
}

/** Root CSS shared by every template: full-frame, non-interactive, RTL Persian text. */
export function rootCss(scope: Scope, fontStackValue: string): string {
  return `.${scope.root}{position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden;pointer-events:none;direction:rtl;font-family:${fontStackValue};font-kerning:normal;font-feature-settings:"kern" 1;text-rendering:geometricPrecision;-webkit-font-smoothing:antialiased;}
.${scope.root} *{box-sizing:border-box;margin:0;padding:0;}`;
}

/** Entrance/exit timing that adapts to short clips. All values are seconds relative to clip start. */
export interface Phases {
  /** entrance duration */
  inDur: number;
  /** exit start (relative) */
  outAt: number;
  /** exit duration */
  outDur: number;
}

export function phasesOf(duration: number, wantIn = 0.9, wantOut = 0.5): Phases {
  const d = Math.max(0.2, duration);
  const inDur = Math.min(wantIn, d * 0.35);
  const outDur = Math.min(wantOut, d * 0.2);
  return { inDur: round(inDur), outAt: round(d - outDur), outDur: round(outDur) };
}
