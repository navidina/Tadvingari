import type { TextStyle, Transform } from '@tadvingari/shared';
import { parseColor, rgbaString, safeColor } from '@tadvingari/templates/lib';

/*
 * Small, pure helpers that turn untrusted document values into safe CSS/HTML fragments.
 * Everything user-controlled that reaches the generated HTML goes through one of these.
 */

/** Format a number for HTML/CSS/JS output (finite, at most `digits` decimals, no exponent). */
export function num(n: number, digits = 4): string {
  if (!Number.isFinite(n)) return '0';
  const f = 10 ** digits;
  const r = Math.round(n * f) / f;
  return Object.is(r, -0) ? '0' : String(r);
}

export function clampNum(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** Escape text for HTML element content or a double-quoted attribute value. */
export function escapeAttr(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A CSS colour value, or `fallback` when `input` is not a plain colour. */
export function cssColor(input: unknown, fallback: string): string {
  return safeColor(input, fallback);
}

/**
 * A CSS `box-shadow`/`text-shadow` value from user input, or null when it contains anything but
 * colours, lengths, commas and parentheses (no `;`, quotes, `url(` or braces).
 */
export function cssShadow(input: string | null | undefined): string | null {
  const v = (input ?? '').trim();
  if (!v || v.length > 200) return null;
  if (!/^[#\w\s.,()%-]+$/.test(v)) return null;
  if (/url\s*\(|expression|var\s*\(/i.test(v)) return null;
  return v;
}

/** A CSS `background` value (colour or simple linear/radial gradient) from user input. */
export function cssBackground(input: string | null | undefined): string | null {
  const v = (input ?? '').trim();
  if (!v || v.length > 300) return null;
  if (/^(linear|radial)-gradient\(/i.test(v)) {
    return /^[#\w\s.,()%-]+$/.test(v) && !/url\s*\(|expression|var\s*\(/i.test(v) ? v : null;
  }
  const c = parseColor(v);
  return c ? rgbaString(c) : null;
}

/**
 * CSS transform placing an element whose box is the full frame: (x, y) is where its centre goes
 * (in % of the frame; 50/50 = centred), then rotation and scale about its centre.
 */
export function frameTransformCss(t: Transform): string {
  const parts: string[] = [];
  const dx = clampNum(t.x, -500, 600) - 50;
  const dy = clampNum(t.y, -500, 600) - 50;
  if (dx !== 0 || dy !== 0) parts.push(`translate(${num(dx, 3)}%, ${num(dy, 3)}%)`);
  if (t.rotation) parts.push(`rotate(${num(clampNum(t.rotation, -3600, 3600), 3)}deg)`);
  if (t.scale !== 1) parts.push(`scale(${num(clampNum(t.scale, 0, 50), 4)})`);
  return parts.length ? parts.join(' ') : 'none';
}

/**
 * CSS placing a box (text block) with its centre at (x%, y%) of the frame, rotated and scaled
 * about its centre.
 */
export function anchoredBoxCss(t: Transform): string {
  const x = clampNum(t.x, -500, 600);
  const y = clampNum(t.y, -500, 600);
  const parts = ['translate(-50%, -50%)'];
  if (t.rotation) parts.push(`rotate(${num(clampNum(t.rotation, -3600, 3600), 3)}deg)`);
  if (t.scale !== 1) parts.push(`scale(${num(clampNum(t.scale, 0, 50), 4)})`);
  return `left:${num(x, 3)}%;top:${num(y, 3)}%;transform:${parts.join(' ')};`;
}

export function opacityCss(t: Transform): string {
  const o = clampNum(t.opacity, 0, 1);
  return o === 1 ? '' : `opacity:${num(o, 3)};`;
}

/**
 * Inline CSS for a text clip's text element. `unit` = px per design px (frame min side / 1080):
 * `fontSize`, stroke width and letter spacing in the document are relative to a 1080 px frame.
 */
export function textStyleCss(style: TextStyle, fontStackValue: string, unit: number): string {
  const size = clampNum(style.fontSize, 4, 600) * unit;
  const css: string[] = [
    `font-family:${fontStackValue}`,
    `font-size:${num(size, 2)}px`,
    `font-weight:${Math.round(clampNum(style.fontWeight, 100, 900) / 100) * 100}`,
    `color:${cssColor(style.color, '#ffffff')}`,
    `line-height:${num(clampNum(style.lineHeight, 0.5, 4), 3)}`,
    `text-align:${style.align === 'left' ? 'left' : style.align === 'right' ? 'right' : 'center'}`,
  ];
  if (style.letterSpacing) css.push(`letter-spacing:${num(clampNum(style.letterSpacing, -50, 200) * unit, 2)}px`);
  const bg = cssBackground(style.background);
  if (bg) {
    css.push(`background:${bg}`);
    css.push(`padding:${num(size * 0.18, 2)}px ${num(size * 0.4, 2)}px`);
    css.push(`border-radius:${num(size * 0.22, 2)}px`);
    css.push('-webkit-box-decoration-break:clone', 'box-decoration-break:clone');
  }
  if (style.stroke && style.stroke.width > 0) {
    const w = clampNum(style.stroke.width, 0, 50) * unit;
    css.push(`-webkit-text-stroke:${num(w, 2)}px ${cssColor(style.stroke.color, '#000000')}`);
    css.push('paint-order:stroke fill');
  }
  const shadow = cssShadow(style.shadow);
  if (shadow) css.push(`text-shadow:${shadow}`);
  return css.join(';') + ';';
}

const MIME_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'video/x-matroska': '.mkv',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/ogg': '.ogg',
  'audio/webm': '.weba',
  'audio/flac': '.flac',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'image/avif': '.avif',
  'font/woff2': '.woff2',
  'font/woff': '.woff',
  'font/ttf': '.ttf',
  'font/otf': '.otf',
  'application/font-woff2': '.woff2',
};

/** File extension for an asset (from its mime type, else from its path/URL, else none). */
export function extensionFor(mime: string, pathOrUrl: string): string {
  const fromMime = MIME_EXT[mime.toLowerCase().split(';')[0]!.trim()];
  if (fromMime) return fromMime;
  const clean = pathOrUrl.split(/[?#]/)[0] ?? '';
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(clean);
  return m ? `.${m[1]!.toLowerCase()}` : '';
}

/** CSS `format()` hint for a font file extension. */
export function fontFormat(ext: string): string {
  switch (ext) {
    case '.woff2':
      return 'woff2';
    case '.woff':
      return 'woff';
    case '.otf':
      return 'opentype';
    default:
      return 'truetype';
  }
}
