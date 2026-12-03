/**
 * Dev tool: snapshot scene templates and build contact sheets.
 *
 *   pnpm --filter @tadvingari/templates exec tsx test/scenes-preview.ts --ids scene.nowruz-sale --aspects 9:16,1:1 --at 1,3,6 --out /tmp/x
 *   pnpm --filter @tadvingari/templates exec tsx test/scenes-preview.ts --sheet ../../docs/templates/scenes-contact-sheet.png
 *
 * `--sheet` renders every scene template (9:16, near the end of its entrance) plus all three
 * aspects of a few templates and tiles them into one PNG.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { Aspect } from '@tadvingari/shared';
import { sceneTemplates } from '../src/scenes/index';
import { buildProject, makeProductPng, snapshot, type HarnessItem } from './scenes-harness';

const run = promisify(execFile);

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function shoot(item: HarnessItem, times: number[], outDir: string, tag: string): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), 'tadv-scene-'));
  if (item.assets) {
    const png = join(dir, 'product.png');
    await makeProductPng(png);
  }
  buildProject(dir, item);
  rmSync(join(outDir, tag), { recursive: true, force: true });
  const shots = await snapshot(dir, times, join(outDir, tag));
  return shots.sort((a, b) => parseFloat(a.replace(/.*at-/, '')) - parseFloat(b.replace(/.*at-/, '')));
}

async function tile(images: string[], cols: number, cellH: number, out: string, pad = 12): Promise<void> {
  const rows: string[] = [];
  const tmp = mkdtempSync(join(tmpdir(), 'tadv-sheet-'));
  for (let r = 0; r * cols < images.length; r++) {
    const row = images.slice(r * cols, r * cols + cols);
    const rowOut = join(tmp, `row-${r}.png`);
    const inputs = row.flatMap((p) => ['-i', p]);
    const scaled = row.map((_, i) => `[${i}:v]scale=-2:${cellH},pad=iw+${pad}:ih+${pad}:${pad / 2}:${pad / 2}:color=0x14121c[s${i}]`).join(';');
    const stack = row.length > 1 ? `${row.map((_, i) => `[s${i}]`).join('')}hstack=inputs=${row.length}[o]` : `[s0]copy[o]`;
    await run('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', `${scaled};${stack}`, '-map', '[o]', rowOut]);
    rows.push(rowOut);
  }
  if (rows.length === 1) {
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', rows[0]!, out]);
    return;
  }
  // Pad rows to equal width, then vstack.
  const inputs = rows.flatMap((p) => ['-i', p]);
  const padded = rows.map((_, i) => `[${i}:v]pad=${cols}*(ih*0.5625+${pad})+${pad}:ih:0:0:color=0x14121c[r${i}]`).join(';');
  await run('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    ...inputs,
    '-filter_complex',
    `${padded};${rows.map((_, i) => `[r${i}]`).join('')}vstack=inputs=${rows.length}[o]`,
    '-map',
    '[o]',
    out,
  ]);
}

async function main(): Promise<void> {
  const out = resolve(arg('out') ?? join(tmpdir(), 'tadv-scenes-preview'));
  mkdirSync(out, { recursive: true });
  const sheet = arg('sheet');
  const quality = (arg('quality') as '720p' | '1080p' | undefined) ?? '720p';
  if (sheet) {
    const frames: string[] = [];
    for (const def of sceneTemplates) {
      const t = Math.min(def.meta.defaultDuration - 0.2, Math.max(3.2, def.meta.defaultDuration * 0.7));
      const shots = await shoot({ def, aspect: '9:16', quality }, [t], out, `${def.meta.id}-sheet`);
      frames.push(...shots);
      process.stdout.write(`${def.meta.id} ✓\n`);
    }
    await tile(frames, 7, 560, resolve(sheet));
    writeFileSync(join(out, 'sheet-frames.txt'), frames.join('\n'));
    process.stdout.write(`sheet → ${resolve(sheet)}\n`);
    return;
  }
  const ids = (arg('ids') ?? '').split(',').filter(Boolean);
  const aspects = (arg('aspects') ?? '9:16').split(',') as Aspect[];
  const times = (arg('at') ?? '1,3,6').split(',').map(Number);
  const withImage = process.argv.includes('--image');
  const defs = ids.length ? sceneTemplates.filter((d) => ids.includes(d.meta.id)) : sceneTemplates;
  for (const def of defs) {
    for (const aspect of aspects) {
      const params: Record<string, string> = {};
      const assets: Record<string, string> = {};
      if (withImage) {
        for (const key of def.scene.assetParams) {
          params[key] = 'asset_product';
          assets.asset_product = 'product.png';
        }
      }
      const tag = `${def.meta.id}-${aspect.replace(':', 'x')}`;
      const shots = await shoot({ def, aspect, quality, params, assets: withImage ? assets : undefined }, times, out, tag);
      const sheetPath = join(out, `${tag}.png`);
      await tile(shots, shots.length, aspect === '16:9' ? 360 : 640, sheetPath);
      process.stdout.write(`${sheetPath}\n`);
    }
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
