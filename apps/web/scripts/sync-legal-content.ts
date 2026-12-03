/*
 * Copies the legal documents (docs/legal/*-fa.md) and the licence texts shown on /licenses (root
 * NOTICE, third_party/hyperframes/*, the OFL texts of the bundled font packages) into
 * src/content/legal/generated.ts, so the web app ships its own copy and never reads the repo at
 * runtime (the standalone Docker image has no docs/ folder).
 *
 *   pnpm --filter @tadvingari/web legal          rewrite the generated file
 *   pnpm --filter @tadvingari/web legal --check  exit 1 when it is out of date
 *
 * src/content/legal/legal-content.test.ts fails when the copy drifts from the sources.
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLegalContent, GENERATED_FILE } from '../src/content/legal/sources';

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(webDir, GENERATED_FILE);

const next = await buildLegalContent(webDir);
const current = await readFile(target, 'utf8').catch(() => '');
if (process.argv.includes('--check')) {
  if (current !== next) {
    console.error(`${GENERATED_FILE} is out of date; run: pnpm --filter @tadvingari/web legal`);
    process.exit(1);
  }
  console.log(`${GENERATED_FILE} is up to date`);
} else if (current === next) {
  console.log(`${GENERATED_FILE} unchanged`);
} else {
  await writeFile(target, next);
  console.log(`wrote ${GENERATED_FILE}`);
}
