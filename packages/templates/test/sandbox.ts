/*
 * Runs a template's script against a linkedom DOM with a recording fake GSAP timeline, so unit tests
 * can check every tween (timing window, targets, eases) without a browser.
 */
import { parseHTML } from 'linkedom';
import type { TemplateOutput } from '../src/types';

type LinkedDocument = ReturnType<typeof parseHTML>['document'];

export interface RecordedTween {
  method: 'to' | 'from' | 'fromTo' | 'set';
  targets: unknown[];
  vars: Record<string, unknown>;
  fromVars?: Record<string, unknown>;
  position: number;
  /** total active time including repeats */
  span: number;
}

const VALID_EASE = /^(none|linear|(power[0-4]|sine|expo|circ|quad|cubic|quart|quint|strong)\.(in|out|inOut)|(back|elastic|bounce)\.(in|out|inOut)(\([\d.,\s]*\))?|steps\(\d+\))$/;

export function isValidEase(e: unknown): boolean {
  return e === undefined || (typeof e === 'string' && VALID_EASE.test(e));
}

function asArray(t: unknown): unknown[] {
  if (Array.isArray(t)) return t;
  if (t && typeof t === 'object' && 'length' in (t as object) && typeof (t as { length: unknown }).length === 'number' && !('nodeType' in (t as object))) {
    return Array.from(t as ArrayLike<unknown>);
  }
  return [t];
}

export function runTemplateScript(output: TemplateOutput, timelineVar = 'tl'): { tweens: RecordedTween[]; document: LinkedDocument; callbacks: number } {
  const { document } = parseHTML(`<!doctype html><html><body><div id="inst">${output.html}</div></body></html>`);
  const tweens: RecordedTween[] = [];
  let callbacks = 0;
  const record = (method: RecordedTween['method'], target: unknown, a: Record<string, unknown>, b: unknown, c?: unknown) => {
    const vars = method === 'fromTo' ? (b as Record<string, unknown>) : a;
    const position = method === 'fromTo' ? c : b;
    if (typeof position !== 'number' || !Number.isFinite(position)) throw new Error(`${method}: non-numeric position ${String(position)}`);
    const duration = method === 'set' ? 0 : typeof vars.duration === 'number' ? vars.duration : 0.5;
    const repeat = typeof vars.repeat === 'number' ? vars.repeat : 0;
    if (repeat < 0) throw new Error('infinite repeat');
    if (typeof vars.onUpdate === 'function') {
      callbacks++;
      (vars.onUpdate as () => void)();
    }
    tweens.push({ method, targets: asArray(target), vars, fromVars: method === 'fromTo' ? a : undefined, position, span: duration * (repeat + 1) });
    return tl;
  };
  const tl = {
    to: (t: unknown, v: Record<string, unknown>, p: unknown) => record('to', t, v, p),
    from: (t: unknown, v: Record<string, unknown>, p: unknown) => record('from', t, v, p),
    set: (t: unknown, v: Record<string, unknown>, p: unknown) => record('set', t, v, p),
    fromTo: (t: unknown, f: Record<string, unknown>, v: Record<string, unknown>, p: unknown) => record('fromTo', t, f, v, p),
  };
  const gsap = { set: () => undefined, timeline: () => tl };
  const fn = new Function(timelineVar, 'gsap', 'document', 'window', output.script);
  fn(tl, gsap, document, { document });
  return { tweens, document, callbacks };
}
