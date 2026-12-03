/*
 * Copies the preview runtime files (HyperFrames runtime + player, GSAP, Persian fonts) into
 * `apps/web/public/hf-runtime/<version>/` so the editor serves them from our own origin.
 * Run with tsx before `next dev` / `next build` (package.json scripts). Idempotent: files whose
 * size and mtime already match are skipped; stale version folders are removed.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { previewStaticFiles } from '@tadvingari/composer/node';
import { HYPERFRAMES_VERSION } from './constants';

const here = dirname(fileURLToPath(import.meta.url));
const publicRoot = resolve(here, '../../../public/hf-runtime');
const outDir = join(publicRoot, HYPERFRAMES_VERSION);

function sameFile(src: string, dest: string): boolean {
  if (!existsSync(dest)) return false;
  const a = statSync(src);
  const b = statSync(dest);
  return a.size === b.size && Math.abs(a.mtimeMs - b.mtimeMs) < 1;
}

export function copyPreviewStatic(): { copied: number; skipped: number; dir: string } {
  mkdirSync(outDir, { recursive: true });
  for (const entry of readdirSync(publicRoot)) {
    if (entry !== HYPERFRAMES_VERSION && !entry.startsWith('.')) rmSync(join(publicRoot, entry), { recursive: true, force: true });
  }
  let copied = 0;
  let skipped = 0;
  for (const [rel, abs] of Object.entries(previewStaticFiles())) {
    if (rel.includes('..') || rel.startsWith('/')) throw new Error(`unsafe static path: ${rel}`);
    const dest = join(outDir, rel);
    if (sameFile(abs, dest)) {
      skipped++;
      continue;
    }
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(abs, dest);
    const st = statSync(abs);
    utimesSync(dest, st.atime, st.mtime);
    copied++;
  }
  return { copied, skipped, dir: outDir };
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const res = copyPreviewStatic();
  console.log(`hf-runtime: ${res.copied} copied, ${res.skipped} up to date → ${res.dir}`);
}
