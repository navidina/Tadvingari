/*
 * Safe CSS value helpers. Every user-controlled value that ends up in generated CSS/JS goes
 * through one of these so a param can never break out of its declaration.
 */

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  orange: '#ffa500',
  purple: '#800080',
  pink: '#ffc0cb',
  gray: '#808080',
  grey: '#808080',
  gold: '#ffd700',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  transparent: '#00000000',
};

const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
const clampUnit = (n: number) => Math.max(0, Math.min(1, n));

/** Parse `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()/rgba()` or a basic named colour. */
export function parseColor(input: unknown): Rgba | null {
  if (typeof input !== 'string') return null;
  let s = input.trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s]!;
  let m = /^#([0-9a-f]{3,4})$/.exec(s);
  if (m) {
    const [r, g, b, a = 'f'] = m[1]!.split('') as [string, string, string, string?];
    return { r: parseInt(r + r, 16), g: parseInt(g + g, 16), b: parseInt(b + b, 16), a: parseInt(a + a, 16) / 255 };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) {
    const hex = m[1]!;
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      a: m[2] ? parseInt(m[2], 16) / 255 : 1,
    };
  }
  m = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(s);
  if (m) {
    const alphaRaw = m[4];
    const a = alphaRaw === undefined ? 1 : alphaRaw.endsWith('%') ? parseFloat(alphaRaw) / 100 : parseFloat(alphaRaw);
    const vals = [m[1], m[2], m[3]].map((v) => parseFloat(v!));
    if (vals.some((v) => !Number.isFinite(v)) || !Number.isFinite(a)) return null;
    return { r: clampByte(vals[0]!), g: clampByte(vals[1]!), b: clampByte(vals[2]!), a: clampUnit(a) };
  }
  return null;
}

/** Serialize as `rgba(r, g, b, a)` (the format GSAP interpolates reliably). */
export function rgbaString(c: Rgba, alpha?: number): string {
  const a = alpha === undefined ? c.a : clampUnit(alpha * c.a);
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${Number(a.toFixed(3))})`;
}

/** A safe colour string for CSS/JS; falls back when the input is not a recognised colour. */
export function safeColor(input: unknown, fallback: string): string {
  const c = parseColor(input) ?? parseColor(fallback);
  if (!c) throw new Error(`invalid fallback colour: ${fallback}`);
  return rgbaString(c);
}

/** Colour with an alpha multiplier applied. */
export function withAlpha(input: unknown, alpha: number, fallback = '#000000'): string {
  const c = parseColor(input) ?? parseColor(fallback)!;
  return rgbaString(c, alpha);
}

/** Relative luminance (WCAG) 0..1. */
export function luminance(input: unknown): number {
  const c = parseColor(input);
  if (!c) return 0;
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/** Black or white, whichever reads better on `background`. */
export function readableOn(background: unknown): string {
  return luminance(background) > 0.45 ? 'rgba(17, 17, 17, 1)' : 'rgba(255, 255, 255, 1)';
}

/** Mix two colours (t = 0 → a, t = 1 → b). */
export function mixColors(a: unknown, b: unknown, t: number): string {
  const ca = parseColor(a) ?? { r: 0, g: 0, b: 0, a: 1 };
  const cb = parseColor(b) ?? { r: 0, g: 0, b: 0, a: 1 };
  const k = clampUnit(t);
  return rgbaString({
    r: clampByte(ca.r + (cb.r - ca.r) * k),
    g: clampByte(ca.g + (cb.g - ca.g) * k),
    b: clampByte(ca.b + (cb.b - ca.b) * k),
    a: ca.a + (cb.a - ca.a) * k,
  });
}

/** Format a pixel length (rounded to 0.1 px). */
export function px(n: number): string {
  return `${Math.round(n * 10) / 10}px`;
}

/** Round to `digits` decimals (used for timings embedded in scripts). */
export function round(n: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
