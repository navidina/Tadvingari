import { randomBytes } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { CompiledProject } from '@tadvingari/composer';
import { writeProject, type LinkMode } from '@tadvingari/composer/node';
import type { RenderOptions, RenderResult, Renderer } from './types';

export interface RenderCompiledOptions extends RenderOptions {
  /** Parent directory for per-render project dirs (default `<tmpdir>/tadvingari-render`). */
  workRoot?: string;
  /** Keep the project dir after the render (debugging). Default false. */
  keepProjectDir?: boolean;
  /** How media files are placed in the project dir (default symlink). */
  media?: LinkMode;
}

export interface RenderCompiledResult extends RenderResult {
  /** The project dir used (already removed unless `keepProjectDir`). */
  projectDir: string;
}

/** A unique, collision-free work directory name. */
export function uniqueDirName(prefix = 'r'): string {
  return `${prefix}-${Date.now().toString(36)}-${process.pid.toString(36)}-${randomBytes(6).toString('hex')}`;
}

/**
 * Write a compiled project into a fresh unique directory, render it and clean the directory up
 * (also on failure/cancel). Safe to call concurrently.
 */
export async function renderCompiledProject(
  renderer: Renderer,
  project: CompiledProject,
  opts: RenderCompiledOptions,
): Promise<RenderCompiledResult> {
  const root = resolve(opts.workRoot ?? join(tmpdir(), 'tadvingari-render'));
  await mkdir(root, { recursive: true });
  const dir = join(root, uniqueDirName());
  try {
    await writeProject(project, dir, { media: opts.media ?? 'symlink', ...(opts.signal ? { signal: opts.signal } : {}) });
    const { workRoot: _w, keepProjectDir: _k, media: _m, ...renderOpts } = opts;
    void _w;
    void _k;
    void _m;
    const result = await renderer.render(dir, renderOpts);
    return { ...result, projectDir: dir };
  } finally {
    if (!opts.keepProjectDir) await rm(dir, { recursive: true, force: true });
  }
}
