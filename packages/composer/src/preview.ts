import type { ProjectDoc } from '@tadvingari/shared';
import { compileProject, RUNTIME_PROJECT_PATH } from './compile';
import type { CompileOptions, CompiledProject } from './types';

/** Static files the web app serves under `staticBaseUrl` for the in-browser preview. */
export const PREVIEW_PLAYER_SCRIPT = 'hyperframes-player.global.js';
export const PREVIEW_RUNTIME_SCRIPT = RUNTIME_PROJECT_PATH;

export interface PreviewOptions extends Omit<CompileOptions, 'mode' | 'staticBaseUrl' | 'resolveStatic'> {
  /** Where gsap.min.js, fonts/*.woff2 and the runtime are served, e.g. '/hf' (see PREVIEW.md). */
  staticBaseUrl: string;
}

export interface PreviewDocument {
  /** Self-contained index.html: every dependency is loaded by absolute URL from our origin. */
  html: string;
  durationSec: number;
  width: number;
  height: number;
  compositionId: string;
  warnings: string[];
  /** Full compile result (files map lists every URL the document loads). */
  project: CompiledProject;
}

/**
 * Compile a document for the browser preview. Load `html` into `<hyperframes-player srcdoc=…>`
 * (or a plain iframe `srcdoc`/blob URL): it already includes the HyperFrames runtime from
 * `staticBaseUrl`, so the player never injects its CDN copy.
 */
export function buildPreviewDocument(doc: ProjectDoc, opts: PreviewOptions): PreviewDocument {
  const project = compileProject(doc, { ...opts, mode: 'preview' });
  return {
    html: project.indexHtml,
    durationSec: project.durationSec,
    width: project.width,
    height: project.height,
    compositionId: project.compositionId,
    warnings: project.warnings,
    project,
  };
}

/** Every URL a preview document loads (for prefetching or CSP `connect-src`/`media-src` lists). */
export function previewDependencies(preview: PreviewDocument | CompiledProject): string[] {
  const files = 'project' in preview ? preview.project.files : preview.files;
  const urls: string[] = [];
  for (const f of Object.values(files)) if (typeof f === 'object' && 'url' in f) urls.push(f.url);
  return urls;
}
