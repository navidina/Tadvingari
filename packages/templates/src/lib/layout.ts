import type { Aspect } from '@tadvingari/shared';
import { px } from './css';

export type Position = 'top' | 'center' | 'bottom';

/** Frame metrics shared by all templates. Sizes are designed at 1080 px and scaled by `u`. */
export interface Frame {
  aspect: Aspect;
  width: number;
  height: number;
  /** Scale unit: min(width, height) / 1080 (1 at 1080p, 0.667 at 720p). */
  u: number;
  /** Horizontal safe inset (px, each side). */
  side: number;
  /** Top safe inset (px). */
  top: number;
  /** Bottom safe inset (px) — clears the platform UI (Reels caption/buttons) on 9:16. */
  bottom: number;
  /** Bottom inset used by captions (slightly higher than `bottom` on 9:16, above the Reels UI). */
  captionBottom: number;
  /** Width of the safe text column (px). */
  safeWidth: number;
}

/*
 * Safe areas: 9:16 follows Instagram Reels / YouTube Shorts guidance (top ~14 %, bottom UI band,
 * right action buttons), 16:9 uses the classic 10 % title-safe margins, 1:1 sits in between.
 */
const SAFE: Record<Aspect, { side: number; top: number; bottom: number; captionBottom: number }> = {
  '9:16': { side: 0.075, top: 0.13, bottom: 0.22, captionBottom: 0.27 },
  '1:1': { side: 0.075, top: 0.08, bottom: 0.09, captionBottom: 0.1 },
  '16:9': { side: 0.1, top: 0.08, bottom: 0.09, captionBottom: 0.085 },
};

export function frameOf(ctx: { aspect: Aspect; width: number; height: number }): Frame {
  const s = SAFE[ctx.aspect];
  const side = ctx.width * s.side;
  return {
    aspect: ctx.aspect,
    width: ctx.width,
    height: ctx.height,
    u: Math.min(ctx.width, ctx.height) / 1080,
    side,
    top: ctx.height * s.top,
    bottom: ctx.height * s.bottom,
    captionBottom: ctx.height * s.captionBottom,
    safeWidth: ctx.width - 2 * side,
  };
}

/** Base caption font size (px) for the frame before style factor and user font scale. */
export function captionBaseFontPx(frame: Frame): number {
  const base: Record<Aspect, number> = { '9:16': 80, '1:1': 68, '16:9': 58 };
  return base[frame.aspect] * frame.u;
}

/** Base headline size (px) for motion text. */
export function headlineBaseFontPx(frame: Frame): number {
  const base: Record<Aspect, number> = { '9:16': 112, '1:1': 96, '16:9': 92 };
  return base[frame.aspect] * frame.u;
}

/**
 * CSS for an absolutely positioned column spanning the safe width and anchored at `position`.
 * Its children are centred horizontally.
 */
export function anchorCss(frame: Frame, position: Position, opts: { bottom?: number; top?: number } = {}): string {
  const top = opts.top ?? frame.top;
  const bottom = opts.bottom ?? frame.bottom;
  const common = `position:absolute;left:${px(frame.side)};right:${px(frame.side)};display:flex;flex-direction:column;align-items:center;`;
  if (position === 'top') return `${common}top:${px(top)};justify-content:flex-start;`;
  if (position === 'bottom') return `${common}bottom:${px(bottom)};justify-content:flex-end;`;
  return `${common}top:${px(top)};bottom:${px(bottom)};justify-content:center;`;
}
