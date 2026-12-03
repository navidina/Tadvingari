/*
 * Phase-0 render cost benchmark (CLI): renders a 30 s 9:16 reel at 720p (+watermark) and 1080p.
 *   pnpm --filter @tadvingari/renderer bench -- [--seconds 30] [--repeats 1] [--workers auto|N] [--core-hour-usd 0.02]
 * Prints a JSON report (machine specs + results) to stdout.
 */
import { HyperFramesRenderer } from '../src/hyperframes';
import { renderCostBenchmark } from '../src/benchmark';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const seconds = Number(arg('seconds') ?? 30);
const repeats = Number(arg('repeats') ?? 1);
const workersArg = arg('workers') ?? 'auto';
const workers = workersArg === 'auto' ? 'auto' : Number(workersArg);
const coreHour = arg('core-hour-usd');

const renderer = new HyperFramesRenderer({
  browserPath:
    process.env.HYPERFRAMES_BROWSER_PATH ?? '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell',
  workers,
});

const report = await renderCostBenchmark({
  durationSec: seconds,
  repeats,
  renderer,
  ...(coreHour ? { costPerCoreHourUsd: Number(coreHour) } : {}),
  onCase: (r) => console.error(`${r.aspect} ${r.quality}${r.watermark ? ' +wm' : ''}: ${(r.renderMs / 1000).toFixed(1)} s (×${r.realtimeFactor} realtime, ${r.coreSecondsPerMinute} core-s/min)`),
});
console.log(JSON.stringify({ seconds, repeats, workers, ...report }, null, 2));
