/** Small, dependency-free colour helpers used by scene templates (hex in, hex/rgba out). */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** True for `#rgb` / `#rrggbb` (with or without `#`). */
export function isHexColor(value: string): boolean {
  return HEX_RE.test(value.trim());
}

/** Parse a hex colour; returns null for anything else (named colours, rgb(), gradients…). */
export function parseHex(value: string): Rgb | null {
  const m = HEX_RE.exec(value.trim());
  if (!m) return null;
  let hex = m[1]!;
  if (hex.length === 3) hex = hex.replace(/./g, (c) => c + c);
  const n = Number.parseInt(hex, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

export function toHex({ r, g, b }: Rgb): string {
  return `#${[r, g, b].map((v) => clamp255(v).toString(16).padStart(2, '0')).join('')}`;
}

/** Normalise any accepted colour to `#rrggbb`; falls back when the input is not a hex colour. */
export function normalizeHex(value: unknown, fallback: string): string {
  if (typeof value === 'string') {
    const rgb = parseHex(value);
    if (rgb) return toHex(rgb);
  }
  const fb = parseHex(fallback);
  return fb ? toHex(fb) : '#000000';
}

/** Linear mix: t=0 → a, t=1 → b. */
export function mix(a: string, b: string, t: number): string {
  const x = parseHex(a) ?? { r: 0, g: 0, b: 0 };
  const y = parseHex(b) ?? { r: 0, g: 0, b: 0 };
  return toHex({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t });
}

export const lighten = (c: string, t: number): string => mix(c, '#ffffff', t);
export const darken = (c: string, t: number): string => mix(c, '#000000', t);

/** `rgba(r,g,b,a)` string from a hex colour. */
export function alpha(c: string, a: number): string {
  const { r, g, b } = parseHex(c) ?? { r: 0, g: 0, b: 0 };
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, Number(a.toFixed(3))))})`;
}

/** WCAG relative luminance (0..1). */
export function luminance(c: string): number {
  const { r, g, b } = parseHex(c) ?? { r: 0, g: 0, b: 0 };
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio (1..21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Pick the more readable of `dark`/`light` text colours on a background. */
export function readableOn(bg: string, dark = '#16121f', light = '#ffffff'): string {
  return contrast(bg, dark) >= contrast(bg, light) ? dark : light;
}

/** True when the colour is perceptually dark. */
export function isDark(c: string): boolean {
  return luminance(c) < 0.22;
}
