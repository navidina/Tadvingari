import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { stepH } from './browser';
import { Client } from './client';
import { startFixtureServer } from './fixtures';
import { copyDemo, stepA, stepB, stepC, stepD, stepE, stepF, stepG, type Ctx } from './flow';
import { makeProductImage, makeSilentVideo, makeTestVideo, probeFile, reencodeUnder } from './media';
import { log, Report } from './report';
import { repoRoot, startStack, type Stack } from './stack';

/*
 * pnpm --filter @tadvingari/e2e-live run [-- --steps A,B,C,D,E,F,G,H] [--no-web] [--demo] [--out <dir>]
 *
 * Starts the whole product on random ports (fresh seeded DB, Redis, local storage, mock providers,
 * api + worker + built web), drives it as a client would and writes out/<run>/report.{md,json}
 * plus the renders, frames and screenshots. --demo also saves the 1080p render (< 5 MB) and frames
 * to docs/demo/. Exit code 1 when any step fails.
 */

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq?.slice(name.length + 3);
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const ALL = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const steps = new Set((arg('steps') ?? ALL.join(',')).toUpperCase().split(',').filter(Boolean));
const web = !flag('no-web') && steps.has('H');
const demo = flag('demo');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const out = path.resolve(arg('out') ?? path.join(repoRoot, 'tools/e2e-live/out', stamp));

async function main(): Promise<number> {
  await mkdir(out, { recursive: true });
  log(`e2e-live → ${out}`);
  const report = new Report();
  const files = { clip: path.join(out, 'input-clip.mp4'), silentClip: path.join(out, 'input-silent.mp4'), productImage: path.join(out, 'input-product.png') };
  const t0 = Date.now();
  await Promise.all([makeTestVideo(files.clip), makeSilentVideo(files.silentClip), makeProductImage(files.productImage)]);
  const input = await probeFile(files.clip);
  log(`test clip: ${input.video?.width}×${input.video?.height} ${input.durationSec} s, audio ${input.audio?.codec} (${Date.now() - t0} ms)`);
  const fixtures = await startFixtureServer(files.productImage);
  let stack: Stack | null = null;
  const stop = async () => {
    const s = stack;
    stack = null;
    await s?.stop();
    await fixtures.close();
  };
  process.once('SIGINT', () => void stop().then(() => process.exit(130)));
  process.once('SIGTERM', () => void stop().then(() => process.exit(143)));
  const meta: Record<string, unknown> = { startedAt: new Date().toISOString(), steps: [...steps].join(','), input };
  try {
    const ts = Date.now();
    stack = await startStack({ web, logDir: path.join(out, 'logs') });
    meta.stackStartSec = (Date.now() - ts) / 1000;
    meta.database = stack.db.name;
    meta.apiUrl = stack.apiUrl;
    meta.webUrl = stack.webUrl;
    log(`stack up in ${meta.stackStartSec} s: api ${stack.apiUrl}, web ${stack.webUrl ?? '—'}, db ${stack.db.name}`);
    const ctx: Ctx = {
      stack,
      api: new Client(stack.apiUrl),
      report,
      out,
      files,
      fixtures,
      phone: `0912${String(Date.now()).slice(-7)}`,
      renders: {},
      extra: {},
    };
    const plan: [string, string, () => Promise<void>, string[]][] = [
      ['A', 'Phone OTP signup/login', () => stepA(ctx), []],
      ['B', 'Upload video, create 9:16 project', () => stepB(ctx), ['A']],
      ['C', 'Transcribe, edit caption, karaoke style, motion template, silence cut', () => stepC(ctx), ['B']],
      ['D', 'Free 720p (watermark) → top-up via mock gateway → 1080p with credit', () => stepD(ctx), ['C']],
      ['E', 'Every AI job type with token reserve/settle; forced failure refund', () => stepE(ctx), ['C']],
      ['F', 'Public render API: business plan, API key, signed webhook, download', () => stepF(ctx), ['A']],
      ['G', 'Aspect ratios 1:1 and 16:9 (short, 720p)', () => stepG(ctx), ['C']],
      ['H', 'Browser: login, editor preview + captions, timeline, wallet', () => stepH(ctx), ['C']],
    ];
    const passed = new Set<string>();
    for (const [id, title, fn, needs] of plan) {
      if (!steps.has(id)) continue;
      const missing = needs.filter((n) => !passed.has(n));
      const ok = await report.step(id, title, fn, missing.length ? { skip: `needs ${missing.join(', ')}` } : {});
      if (ok) passed.add(id);
    }
    if (demo && ctx.renders['hd-1080p']) {
      const demoDir = path.join(repoRoot, 'docs/demo');
      const saved = await copyDemo(ctx, demoDir, 5 * 1024 * 1024, reencodeUnder);
      for (const f of [...(ctx.renders['hd-1080p']?.frames ?? []), ...(ctx.renders['free-720p']?.frames ?? []).slice(0, 3)]) {
        await copyFile(f, path.join(demoDir, path.basename(f)));
      }
      for (const f of ['sheet-free-720p.png', 'sheet-hd-1080p.png', ...((ctx.extra.webShots as string[] | undefined) ?? []).map((s) => path.basename(s))]) {
        await copyFile(path.join(out, f), path.join(demoDir, f)).catch(() => undefined);
      }
      for (const k of ['aspect-1x1', 'aspect-16x9', 'public-api']) {
        const fr = ctx.renders[k]?.frames.at(-1);
        if (fr) await copyFile(fr, path.join(demoDir, path.basename(fr)));
      }
      meta.demo = saved;
      log(`demo saved: ${JSON.stringify(saved)}`);
    }
    meta.renders = Object.fromEntries(Object.entries(ctx.renders).map(([k, v]) => [k, { renderSec: v.renderSec, bytes: v.probe.sizeBytes, size: `${v.probe.video?.width}x${v.probe.video?.height}`, durationSec: v.probe.durationSec, audio: v.probe.audio?.codec ?? null }]));
    meta.ai = ctx.extra.aiRows;
  } catch (err) {
    log(`fatal: ${(err as Error).stack ?? err}`);
    meta.fatal = String((err as Error).message ?? err);
  } finally {
    await stop();
    meta.totalSec = (Date.now() - t0) / 1000;
    await report.write(path.join(out, 'report.json'), path.join(out, 'report.md'), meta);
  }
  log(`\nreport: ${path.join(out, 'report.md')}`);
  for (const s of report.steps) log(`  ${s.id} ${s.status.padEnd(4)} ${(s.durationMs / 1000).toFixed(1).padStart(6)} s  ${s.title}`);
  return report.failed.length || meta.fatal ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
