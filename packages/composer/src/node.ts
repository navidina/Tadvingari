/*
 * Node-only helpers of @tadvingari/composer: locating the bundled static runtime files (GSAP,
 * Persian fonts, HyperFrames runtime), compiling for the render worker and materializing a
 * compiled project on disk.
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { copyFile, link, mkdir, stat, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ProjectDoc } from '@tadvingari/shared';
import { BUILTIN_FONT_FACES, type BuiltinFontFamily } from '@tadvingari/templates/lib';
import { compileProject, GSAP_PROJECT_PATH, RUNTIME_PROJECT_PATH } from './compile';
import type { CompileOptions, CompiledProject, ProjectFile, StaticFileRef } from './types';

const require = createRequire(import.meta.url);

function packageDir(pkg: string): string {
  return dirname(require.resolve(`${pkg}/package.json`));
}

/** Absolute paths of bundled static runtime files, keyed by project-relative path. */
export interface StaticFiles {
  /** Absolute path of gsap.min.js inside node_modules/gsap. */
  gsap: string;
  /** Font family → { 'fonts/Vazirmatn-Regular.woff2': absPath, … } */
  fonts: Record<string, Record<string, string>>;
  /** Absolute path of the HyperFrames runtime IIFE (preview only). */
  runtime: string;
  /** Absolute path of the `<hyperframes-player>` web component (IIFE build, preview only). */
  player: string;
}

let cachedStatic: StaticFiles | null = null;

/** Locate gsap.min.js, the bundled Persian font files and the HyperFrames runtime/player. */
export function staticFiles(): StaticFiles {
  if (cachedStatic) return cachedStatic;
  const fonts: Record<string, Record<string, string>> = {};
  for (const face of BUILTIN_FONT_FACES) {
    (fonts[face.family] ??= {})[face.projectPath] = join(packageDir(face.pkg), face.path);
  }
  const playerDir = dirname(require.resolve('@hyperframes/player'));
  cachedStatic = {
    gsap: join(packageDir('gsap'), 'dist', 'gsap.min.js'),
    fonts,
    runtime: require.resolve('@hyperframes/core/runtime'),
    player: join(playerDir, 'hyperframes-player.global.js'),
  };
  return cachedStatic;
}

/** Path of the woff2 file of one built-in face. */
function fontPath(family: BuiltinFontFamily, projectPath: string): string {
  const p = staticFiles().fonts[family]?.[projectPath];
  if (!p) throw new Error(`unknown font file ${projectPath}`);
  return p;
}

/** `resolveStatic` for the render worker: copy the files from node_modules. */
export function nodeStaticResolver(): (ref: StaticFileRef, projectPath: string) => ProjectFile {
  return (ref, projectPath) => {
    switch (ref.kind) {
      case 'gsap':
        return { copyFrom: staticFiles().gsap };
      case 'font':
        return { copyFrom: fontPath(ref.face.family, projectPath) };
      case 'runtime':
        return { copyFrom: staticFiles().runtime };
    }
  };
}

/** `compileProject` in render mode with the bundled static files resolved from node_modules. */
export function compileProjectForRender(
  doc: ProjectDoc,
  opts: Omit<CompileOptions, 'mode' | 'resolveStatic' | 'staticBaseUrl'>,
): CompiledProject {
  return compileProject(doc, { ...opts, mode: 'render', resolveStatic: nodeStaticResolver() });
}

/**
 * Every static file the web app must serve under its preview `staticBaseUrl` (see PREVIEW.md):
 * relative path → absolute source path. Includes `hyperframes-player.global.js`.
 */
export function previewStaticFiles(): Record<string, string> {
  const s = staticFiles();
  const out: Record<string, string> = {
    [GSAP_PROJECT_PATH]: s.gsap,
    [RUNTIME_PROJECT_PATH]: s.runtime,
    'hyperframes-player.global.js': s.player,
  };
  for (const files of Object.values(s.fonts)) Object.assign(out, files);
  return out;
}

export type LinkMode = 'symlink' | 'hardlink' | 'copy';

export interface WriteProjectOptions {
  /**
   * How `copyFrom` media files are materialized (default 'symlink', falling back to a copy).
   * Static files (gsap, fonts) are always copied — they are small and the project dir must stay
   * valid on its own.
   */
  media?: LinkMode;
  /** Fetch implementation for `{ url }` files (default: global fetch). */
  fetch?: typeof fetch;
  /** Abort downloads. */
  signal?: AbortSignal;
}

function safeTarget(dir: string, rel: string): string {
  if (!rel || isAbsolute(rel) || rel.includes('\0')) throw new Error(`unsafe project path: ${rel}`);
  const target = resolve(dir, normalize(rel));
  if (target !== dir && !target.startsWith(dir.endsWith(sep) ? dir : dir + sep)) throw new Error(`unsafe project path: ${rel}`);
  return target;
}

async function materialize(source: string, target: string, mode: LinkMode): Promise<void> {
  if (mode === 'symlink') {
    try {
      await symlink(resolve(source), target);
      return;
    } catch {
      /* fall through to copy (e.g. filesystem without symlinks) */
    }
  } else if (mode === 'hardlink') {
    try {
      await link(source, target);
      return;
    } catch {
      /* cross-device: copy instead */
    }
  }
  await copyFile(source, target);
}

/**
 * Materialize a compiled project into `dir`: write string files, copy/symlink `copyFrom` files and
 * download `url` files. Returns the absolute path of index.html.
 */
export async function writeProject(project: CompiledProject, dir: string, opts: WriteProjectOptions = {}): Promise<string> {
  const root = resolve(dir);
  await mkdir(root, { recursive: true });
  const doFetch = opts.fetch ?? globalThis.fetch;
  const entries = Object.entries(project.files);
  for (const [rel, file] of entries) {
    const target = safeTarget(root, rel);
    await mkdir(dirname(target), { recursive: true });
    if (typeof file === 'string') {
      await writeFile(target, file, 'utf8');
    } else if ('copyFrom' in file) {
      await stat(file.copyFrom); // fail early with ENOENT naming the missing source
      const isMedia = rel.startsWith('assets/');
      await materialize(file.copyFrom, target, isMedia ? (opts.media ?? 'symlink') : 'copy');
    } else {
      const res = await doFetch(file.url, opts.signal ? { signal: opts.signal } : {});
      if (!res.ok || !res.body) throw new Error(`download failed (${res.status}) for ${rel}`);
      await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(target));
    }
  }
  return join(root, 'index.html');
}

/** Stable short hash of a compiled project's index.html (cache keys, log correlation). */
export function projectHash(project: CompiledProject): string {
  return createHash('sha256').update(project.indexHtml).digest('hex').slice(0, 16);
}
