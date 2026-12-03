import type { Quality } from '@tadvingari/shared';
import type { TemplateBrand, TemplateDef } from '@tadvingari/templates';
import type { FontFaceFile } from '@tadvingari/templates/lib';

/**
 * A file of the generated HyperFrames project:
 * - `string`               literal file contents (index.html, css)
 * - `{ copyFrom: path }`   copy (or symlink) a local file — render worker (gsap.min.js, fonts, media)
 * - `{ url }`              fetch from a URL — remote media for the render worker; in preview mode
 *                          the entry only documents a dependency the HTML loads by absolute URL
 */
export type ProjectFile = string | { copyFrom: string } | { url: string };

/** Where an asset referenced by the document can be read from. */
export type AssetSource =
  | { kind: 'file'; path: string; mime: string; durationSec?: number | null }
  | { kind: 'url'; url: string; mime: string; durationSec?: number | null };

/** A static runtime file the composition needs (resolved by `CompileOptions.resolveStatic`). */
export type StaticFileRef =
  | { kind: 'gsap' }
  | { kind: 'font'; face: FontFaceFile }
  /** The HyperFrames runtime IIFE — only referenced in preview mode. */
  | { kind: 'runtime' };

/** Minimal template lookup (defaults to the built-in `@tadvingari/templates` registry). */
export interface TemplateLookup {
  get(id: string): TemplateDef | undefined;
}

export interface CompileOptions {
  quality: Quality;
  /** Inject the free-tier watermark layer. */
  watermark: boolean;
  /**
   * 'render' = files for the server renderer (relative paths + `copyFrom` local files);
   * 'preview' = a self-contained index.html for the in-browser player that loads gsap, fonts,
   * the HyperFrames runtime and media by absolute URL from our own origin.
   */
  mode: 'render' | 'preview';
  /** Resolve every asset id the document references (see shared `collectAssetIds`). */
  resolveAsset: (assetId: string) => AssetSource;
  /**
   * Base URL/path of static runtime files in preview mode (`gsap.min.js`, `fonts/*.woff2`,
   * `hyperframe.runtime.iife.js`), e.g. `/hf`. Required in preview mode unless `resolveStatic`
   * is given. See PREVIEW.md.
   */
  staticBaseUrl?: string;
  /**
   * Resolve a static runtime file. Render mode needs it (use `compileProjectForRender` /
   * `nodeStaticResolver()` from `@tadvingari/composer/node`); preview mode defaults to
   * `{ url: staticBaseUrl + '/' + projectPath }`.
   */
  resolveStatic?: (ref: StaticFileRef, projectPath: string) => ProjectFile;
  brand?: TemplateBrand;
  /**
   * Custom font faces to bundle (brand-kit font uploads): each `family` gets an `@font-face` whose
   * source is `resolveAsset(assetId)`, so templates (via `brand.headingFontFamily`/`bodyFontFamily`)
   * and text clips can use the family. Built-in family names and unsafe names are ignored.
   */
  fonts?: readonly CustomFontFace[];
  /** Template registry to use (defaults to the built-in registry). */
  templates?: TemplateLookup;
  /**
   * A motion/scene clip whose `templateId` the lookup does not know: 'error' throws (the export
   * would otherwise silently miss content the user may have paid for), 'skip' drops the clip with a
   * warning. Default: 'error' in render mode, 'skip' in preview mode.
   */
  unknownTemplates?: 'error' | 'skip';
  /** Stable composition id (defaults to 'tadvingari'). */
  compositionId?: string;
  /** Document title (defaults to the Persian product name). */
  title?: string;
}

/** A custom (uploaded) font family and the asset holding its file (woff2/woff/ttf/otf). */
export interface CustomFontFace {
  family: string;
  assetId: string;
}

export interface CompiledProject {
  /** Every file of the project directory keyed by relative path (includes 'index.html'). */
  files: Record<string, ProjectFile>;
  /** Contents of index.html (same as files['index.html']). */
  indexHtml: string;
  /** Final duration after cuts (seconds). */
  durationSec: number;
  width: number;
  height: number;
  /** Composition id registered in `window.__timelines`. */
  compositionId: string;
  /** Non-fatal problems (unknown templates, skipped clips …), in English, for logs. */
  warnings: string[];
}
