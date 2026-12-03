/*
 * Manual preview: render templates and extract frames for visual review.
 *   pnpm --filter @tadvingari/templates exec tsx test/preview.ts <id|all> [aspect] [t1,t2,...] [outDir]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Aspect } from '@tadvingari/shared';
import { ALL_TEMPLATES } from '../src/index';
import { buildProject, extractFrame, renderProject } from './harness';

const [idArg = 'all', aspectArg = '9:16', timesArg = '', outArg = '/tmp/tadv-preview'] = process.argv.slice(2);
const aspect = aspectArg as Aspect;
const defs = ALL_TEMPLATES.filter((d) => d.meta.kind !== 'scene' && (idArg === 'all' || idArg.split(',').includes(d.meta.id)));
mkdirSync(outArg, { recursive: true });

for (const def of defs) {
  const dir = join(outArg, `${def.meta.id}-${aspect.replace(':', 'x')}`);
  const duration = def.meta.kind === 'caption' ? 6 : 4;
  const { ctx } = buildProject(def, dir, { aspect, duration });
  const t0 = Date.now();
  const r = await renderProject(dir);
  if (!r.ok) {
    console.error(`${def.meta.id}: render failed\n${r.output.slice(-2000)}`);
    continue;
  }
  const times = timesArg ? timesArg.split(',').map(Number) : [ctx.duration * 0.5];
  for (const t of times) await extractFrame(r.file, t, join(outArg, `${def.meta.id}-${aspect.replace(':', 'x')}-${t}.png`));
  console.log(`${def.meta.id}: ok in ${Date.now() - t0} ms → ${dir}`);
}
