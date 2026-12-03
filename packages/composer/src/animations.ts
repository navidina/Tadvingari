import type { Transition, TransitionType } from '@tadvingari/shared';
import { num } from './style';

/*
 * GSAP snippets for clip transitions and text-clip animation presets. Every snippet only adds
 * tweens to the composition timeline `tl` and only targets the composer's own wrapper elements
 * (never a <video>/<img> clip element itself, never visibility or media state).
 */

/** Context for script generation. Times are absolute seconds on the (cut) timeline. */
export interface AnimTarget {
  /** CSS selector of the element to animate (composer-generated, never user input). */
  selector: string;
  start: number;
  duration: number;
  /** px per design px (frame min side / 1080). */
  unit: number;
}

const TRANSITION_EASE_IN = 'power2.out';
const TRANSITION_EASE_OUT = 'power2.in';

type Props = Record<string, string | number | boolean>;

function propsJs(p: Props): string {
  return `{${Object.entries(p)
    .map(([k, v]) => `${k}:${typeof v === 'number' ? num(v) : typeof v === 'boolean' ? String(v) : JSON.stringify(v)}`)
    .join(',')}}`;
}

function tween(selector: string, from: Props, to: Props, duration: number, ease: string, at: number): string {
  const toWith: Props = { ...to, duration: Number(num(duration)), ease, immediateRender: false };
  return `tl.fromTo(${JSON.stringify(selector)},${propsJs(from)},${propsJs(toWith)},${num(at)});`;
}

function transitionStates(type: TransitionType, unit: number): { hidden: Props; shown: Props; exit: Props } | null {
  switch (type) {
    case 'fade':
      return { hidden: { opacity: 0 }, shown: { opacity: 1 }, exit: { opacity: 0 } };
    case 'slide-left':
      return { hidden: { xPercent: 100 }, shown: { xPercent: 0 }, exit: { xPercent: -100 } };
    case 'slide-right':
      return { hidden: { xPercent: -100 }, shown: { xPercent: 0 }, exit: { xPercent: 100 } };
    case 'slide-up':
      return { hidden: { yPercent: 100 }, shown: { yPercent: 0 }, exit: { yPercent: -100 } };
    case 'zoom':
      return { hidden: { scale: 0.6, opacity: 0 }, shown: { scale: 1, opacity: 1 }, exit: { scale: 1.3, opacity: 0 } };
    case 'blur': {
      const b = `blur(${num(Math.max(4, 36 * unit), 1)}px)`;
      return { hidden: { filter: b, opacity: 0 }, shown: { filter: 'blur(0px)', opacity: 1 }, exit: { filter: b, opacity: 0 } };
    }
    case 'wipe':
      // RTL wipe: revealed from the right edge towards the left, hidden the same way.
      return {
        hidden: { clipPath: 'inset(0% 0% 0% 100%)' },
        shown: { clipPath: 'inset(0% 0% 0% 0%)' },
        exit: { clipPath: 'inset(0% 100% 0% 0%)' },
      };
    case 'none':
      return null;
  }
}

/** Transition length actually used for a clip (each edge gets at most half the clip). */
export function effectiveTransitionDuration(t: Transition | undefined, clipDuration: number): number {
  if (!t || t.type === 'none') return 0;
  const d = Math.min(Math.max(0, t.duration), clipDuration / 2);
  return d >= 0.01 ? d : 0;
}

/** GSAP code for a clip's entrance (`edge: 'in'`) or exit (`edge: 'out'`) transition. */
export function transitionScript(target: AnimTarget, t: Transition | undefined, edge: 'in' | 'out'): string {
  const d = effectiveTransitionDuration(t, target.duration);
  if (!t || d === 0) return '';
  const states = transitionStates(t.type, target.unit);
  if (!states) return '';
  if (edge === 'in') return tween(target.selector, states.hidden, states.shown, d, TRANSITION_EASE_IN, target.start);
  return tween(target.selector, states.shown, states.exit, d, TRANSITION_EASE_OUT, target.start + target.duration - d);
}

// ---------------------------------------------------------------------------
// Text animation presets
// ---------------------------------------------------------------------------

export const TEXT_ANIMATION_IDS = [
  'none',
  'fade',
  'slide-up',
  'slide-down',
  'pop',
  'zoom',
  'blur-in',
  'bounce',
  'typewriter',
  'word-pop',
] as const;
export type TextAnimationId = (typeof TEXT_ANIMATION_IDS)[number];

/** Persian labels for the editor's animation picker. */
export const TEXT_ANIMATION_LABELS_FA: Record<TextAnimationId, string> = {
  none: 'بدون انیمیشن',
  fade: 'محو شدن',
  'slide-up': 'ورود از پایین',
  'slide-down': 'ورود از بالا',
  pop: 'پرش',
  zoom: 'بزرگ‌نمایی',
  'blur-in': 'ورود از تاری',
  bounce: 'جهش',
  typewriter: 'کلمه به کلمه',
  'word-pop': 'پرش کلمه‌ها',
};

export function isTextAnimationId(id: string): id is TextAnimationId {
  return (TEXT_ANIMATION_IDS as readonly string[]).includes(id);
}

/** Does the preset animate individual words (`.<wordClass>` spans)? */
export function isWordAnimation(id: string): boolean {
  return id === 'typewriter' || id === 'word-pop';
}

export interface TextAnimTarget extends AnimTarget {
  /** Selector of the word spans inside the text element (for word presets). */
  wordSelector: string;
  /** Frame height in px (slide distances). */
  frameHeight: number;
}

/**
 * GSAP code for a text clip's animation preset: an entrance at the clip start and a short fade
 * out at its end. Unknown ids behave like 'fade'.
 */
export function textAnimationScript(target: TextAnimTarget, presetId: string): string {
  const id: TextAnimationId = isTextAnimationId(presetId) ? presetId : 'fade';
  if (id === 'none') return '';
  const { selector, start, duration, unit, frameHeight } = target;
  const inDur = Math.max(0.05, Math.min(0.7, duration * 0.35));
  const outDur = Math.max(0.05, Math.min(0.35, duration * 0.15));
  const outAt = start + duration - outDur;
  const lines: string[] = [];
  const slide = Math.round(frameHeight * 0.06);
  switch (id) {
    case 'fade':
      lines.push(tween(selector, { opacity: 0 }, { opacity: 1 }, inDur, 'power1.out', start));
      break;
    case 'slide-up':
      lines.push(tween(selector, { y: slide, opacity: 0 }, { y: 0, opacity: 1 }, inDur, 'power3.out', start));
      break;
    case 'slide-down':
      lines.push(tween(selector, { y: -slide, opacity: 0 }, { y: 0, opacity: 1 }, inDur, 'power3.out', start));
      break;
    case 'pop':
      lines.push(tween(selector, { scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1 }, inDur, 'back.out(2.2)', start));
      break;
    case 'zoom':
      lines.push(tween(selector, { scale: 1.6, opacity: 0 }, { scale: 1, opacity: 1 }, inDur, 'power3.out', start));
      break;
    case 'blur-in': {
      const b = `blur(${num(Math.max(4, 28 * unit), 1)}px)`;
      lines.push(tween(selector, { filter: b, opacity: 0 }, { filter: 'blur(0px)', opacity: 1 }, inDur, 'power2.out', start));
      break;
    }
    case 'bounce':
      lines.push(tween(selector, { y: -slide * 2, opacity: 0 }, { y: 0, opacity: 1 }, Math.min(1, duration * 0.45), 'bounce.out', start));
      break;
    case 'typewriter':
    case 'word-pop': {
      // Words appear one after another over at most 60 % of the clip (max 0.25 s per word).
      const words = JSON.stringify(target.wordSelector);
      const span = num(Math.max(0.05, duration * 0.6));
      const from = id === 'typewriter' ? '{opacity:0}' : '{opacity:0,scale:0.3}';
      const to = id === 'typewriter' ? '{opacity:1' : '{opacity:1,scale:1';
      const ease = id === 'typewriter' ? 'none' : 'back.out(2.5)';
      lines.push(
        `(function(){var ws=gsap.utils.toArray(${words});if(!ws.length)return;var st=Math.min(0.25,${span}/ws.length);` +
          `tl.fromTo(ws,${from},${to},duration:Math.max(0.04,Math.min(0.3,st*1.5)),ease:${JSON.stringify(ease)},stagger:st,immediateRender:false},${num(start)});})();`,
      );
      break;
    }
  }
  if (duration > inDur + outDur + 0.05) {
    lines.push(tween(selector, { opacity: 1 }, { opacity: 0 }, outDur, 'power1.in', outAt));
  }
  return lines.join('\n');
}
