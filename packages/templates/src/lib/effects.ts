import { parseColor, px, rgbaString } from './css';

/**
 * Solid outline around text built from text-shadows (reliable for joined Persian glyphs, unlike
 * `-webkit-text-stroke`, which draws over the fill and shows contour overlaps).
 */
export function outlineShadow(color: string, widthPx: number, steps = 16): string {
  const c = rgbaString(parseColor(color) ?? { r: 0, g: 0, b: 0, a: 1 });
  const parts: string[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    parts.push(`${px(Math.cos(a) * widthPx)} ${px(Math.sin(a) * widthPx)} 0 ${c}`);
  }
  return parts.join(', ');
}

/** Soft drop shadow for legibility over video. */
export function softShadow(fontPx: number, alpha = 0.55): string {
  return `0 ${px(fontPx * 0.04)} ${px(fontPx * 0.14)} rgba(0, 0, 0, ${alpha})`;
}

/** Outline + depth shadow, the classic Reels caption look. */
export function captionStroke(color: string, fontPx: number, weight = 0.075): string {
  const w = Math.max(1, fontPx * weight);
  return `${outlineShadow(color, w)}, 0 ${px(w * 1.4)} ${px(w * 2.2)} rgba(0, 0, 0, 0.45)`;
}

/** Neon glow text-shadow with a fixed structure (so GSAP can interpolate between states). */
export function neonShadow(color: string, fontPx: number, intensity: number, core = 'rgba(255, 255, 255, 1)'): string {
  const c = parseColor(color) ?? { r: 0, g: 229, b: 255, a: 1 };
  const k = Math.max(0, Math.min(1, intensity));
  const coreC = parseColor(core) ?? { r: 255, g: 255, b: 255, a: 1 };
  return [
    `0px 0px ${px(fontPx * 0.03)} ${rgbaString(coreC, k * 0.9)}`,
    `0px 0px ${px(fontPx * 0.12)} ${rgbaString(c, k)}`,
    `0px 0px ${px(fontPx * 0.3)} ${rgbaString(c, k * 0.85)}`,
    `0px 0px ${px(fontPx * 0.6)} ${rgbaString(c, k * 0.6)}`,
  ].join(', ');
}
