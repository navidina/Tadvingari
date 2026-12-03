/*
 * Built-in Persian font families. Templates reference fonts only by family name; the composer
 * bundles the matching woff2 files (see `BUILTIN_FONT_FACES`) into every render/preview project,
 * so no font is ever fetched from a CDN.
 */

export const FONT_VAZIRMATN = 'Vazirmatn';
export const FONT_SHABNAM = 'Shabnam';
export const FONT_SAHEL = 'Sahel';
export const FONT_SAMIM = 'Samim';

/** The project-wide default font. */
export const DEFAULT_FONT_FAMILY = FONT_VAZIRMATN;

export const BUILTIN_FONT_FAMILIES = [FONT_VAZIRMATN, FONT_SHABNAM, FONT_SAHEL, FONT_SAMIM] as const;
export type BuiltinFontFamily = (typeof BUILTIN_FONT_FAMILIES)[number];

export const FONT_LABELS_FA: Record<BuiltinFontFamily, string> = {
  Vazirmatn: 'وزیرمتن',
  Shabnam: 'شبنم',
  Sahel: 'ساحل',
  Samim: 'صمیم',
};

/** One static woff2 face of a built-in family, located inside its npm package. */
export interface FontFaceFile {
  family: BuiltinFontFamily;
  weight: number;
  /** npm package that ships the file. */
  pkg: 'vazirmatn' | 'shabnam-font' | 'sahel-font' | 'samim-font';
  /** Path of the woff2 file relative to the package root. */
  path: string;
  /** Suggested project-relative output path, e.g. `fonts/Vazirmatn-Black.woff2`. */
  projectPath: string;
}

function face(family: BuiltinFontFamily, weight: number, pkg: FontFaceFile['pkg'], dir: string, file: string): FontFaceFile {
  return { family, weight, pkg, path: `${dir}/${file}`, projectPath: `fonts/${file}` };
}

const VAZ_DIR = 'fonts/webfonts';
/** Every bundled face. Weights not listed fall back to the nearest available weight. */
export const BUILTIN_FONT_FACES: readonly FontFaceFile[] = [
  face('Vazirmatn', 100, 'vazirmatn', VAZ_DIR, 'Vazirmatn-Thin.woff2'),
  face('Vazirmatn', 200, 'vazirmatn', VAZ_DIR, 'Vazirmatn-ExtraLight.woff2'),
  face('Vazirmatn', 300, 'vazirmatn', VAZ_DIR, 'Vazirmatn-Light.woff2'),
  face('Vazirmatn', 400, 'vazirmatn', VAZ_DIR, 'Vazirmatn-Regular.woff2'),
  face('Vazirmatn', 500, 'vazirmatn', VAZ_DIR, 'Vazirmatn-Medium.woff2'),
  face('Vazirmatn', 600, 'vazirmatn', VAZ_DIR, 'Vazirmatn-SemiBold.woff2'),
  face('Vazirmatn', 700, 'vazirmatn', VAZ_DIR, 'Vazirmatn-Bold.woff2'),
  face('Vazirmatn', 800, 'vazirmatn', VAZ_DIR, 'Vazirmatn-ExtraBold.woff2'),
  face('Vazirmatn', 900, 'vazirmatn', VAZ_DIR, 'Vazirmatn-Black.woff2'),
  face('Shabnam', 100, 'shabnam-font', 'dist', 'Shabnam-Thin.woff2'),
  face('Shabnam', 300, 'shabnam-font', 'dist', 'Shabnam-Light.woff2'),
  face('Shabnam', 400, 'shabnam-font', 'dist', 'Shabnam.woff2'),
  face('Shabnam', 500, 'shabnam-font', 'dist', 'Shabnam-Medium.woff2'),
  face('Shabnam', 700, 'shabnam-font', 'dist', 'Shabnam-Bold.woff2'),
  face('Sahel', 300, 'sahel-font', 'dist', 'Sahel-Light.woff2'),
  face('Sahel', 400, 'sahel-font', 'dist', 'Sahel.woff2'),
  face('Sahel', 600, 'sahel-font', 'dist', 'Sahel-SemiBold.woff2'),
  face('Sahel', 700, 'sahel-font', 'dist', 'Sahel-Bold.woff2'),
  face('Sahel', 900, 'sahel-font', 'dist', 'Sahel-Black.woff2'),
  face('Samim', 400, 'samim-font', 'dist', 'Samim.woff2'),
  face('Samim', 500, 'samim-font', 'dist', 'Samim-Medium.woff2'),
  face('Samim', 700, 'samim-font', 'dist', 'Samim-Bold.woff2'),
];

export function isBuiltinFont(family: string): family is BuiltinFontFamily {
  return (BUILTIN_FONT_FAMILIES as readonly string[]).includes(family);
}

/** Faces of one built-in family. */
export function fontFacesOf(family: BuiltinFontFamily): FontFaceFile[] {
  return BUILTIN_FONT_FACES.filter((f) => f.family === family);
}

/**
 * `@font-face` rules for the given families. `urlFor` maps a face to the URL/path used in `src`
 * (default: its `projectPath`, i.e. `fonts/<file>.woff2` relative to index.html).
 */
export function fontFaceCss(
  families: Iterable<string>,
  urlFor: (face: FontFaceFile) => string = (f) => f.projectPath,
): string {
  const rules: string[] = [];
  const seen = new Set<string>();
  for (const family of families) {
    if (!isBuiltinFont(family) || seen.has(family)) continue;
    seen.add(family);
    for (const f of fontFacesOf(family)) {
      rules.push(
        `@font-face{font-family:"${f.family}";src:url("${urlFor(f)}") format("woff2");font-weight:${f.weight};font-style:normal;font-display:block;}`,
      );
    }
  }
  return rules.join('\n');
}

/** Only plain family names are allowed in generated CSS (brand fonts come from user input). */
const SAFE_FAMILY_RE = /^[\p{L}\p{N} _-]{1,64}$/u;

export function sanitizeFontFamily(family: string | null | undefined): string | null {
  const name = (family ?? '').trim();
  return name && SAFE_FAMILY_RE.test(name) ? name : null;
}

/**
 * Pick the font family for a template instance: explicit template param, then the context font
 * (brand/project default), then Vazirmatn.
 */
export function resolveFontFamily(param: string | null | undefined, contextFamily: string | null | undefined): string {
  return sanitizeFontFamily(param) ?? sanitizeFontFamily(contextFamily) ?? DEFAULT_FONT_FAMILY;
}

/** CSS `font-family` value with Persian-capable fallbacks. */
export function fontStack(family: string): string {
  const name = sanitizeFontFamily(family) ?? DEFAULT_FONT_FAMILY;
  const stack = [name];
  if (name !== DEFAULT_FONT_FAMILY) stack.push(DEFAULT_FONT_FAMILY);
  return `${stack.map((f) => `"${f}"`).join(', ')}, Tahoma, sans-serif`;
}

/** Families the composer should bundle for a template that renders with `family`. */
export function fontsToBundle(family: string): string[] {
  const out: string[] = [];
  if (isBuiltinFont(family)) out.push(family);
  if (!out.includes(DEFAULT_FONT_FAMILY)) out.push(DEFAULT_FONT_FAMILY);
  return out;
}
