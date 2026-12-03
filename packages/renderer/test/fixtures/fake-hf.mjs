#!/usr/bin/env node
// Stand-in for the hyperframes CLI used by renderer unit tests. Behaviour is chosen by FAKE_MODE:
//   ok    – print progress lines, copy FAKE_SRC to the -o path, exit 0
//   fail  – print a few lines and an error, exit 3
//   hang  – spawn a long-lived grandchild (pid written to FAKE_PIDFILE) and never exit
import { spawn } from 'node:child_process';
import { copyFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const out = args[args.indexOf('-o') + 1];
const mode = process.env.FAKE_MODE ?? 'ok';
writeFileSync(process.env.FAKE_ARGSFILE ?? '/dev/null', JSON.stringify({ args, cwd: process.cwd(), lock: process.env.HYPERFRAMES_RENDER_LOCK ?? null, telemetry: process.env.HYPERFRAMES_NO_TELEMETRY ?? null, browser: process.env.HYPERFRAMES_BROWSER_PATH ?? null }));

const progress = (code, done, total, pct) => console.log(`@hf-progress ${JSON.stringify({ code, done, total, pct })}`);

if (mode === 'ok') {
  console.log('  ████░░░░  10%  Preparing');
  progress('compile', 0, 1, 5);
  progress('capture', 10, 90, 30);
  progress('capture', 90, 90, 80);
  progress('capture', 90, 90, 70); // out of order: must not go backwards
  progress('encode', 90, 90, 90);
  console.log('@hf-progress not-json');
  progress('assemble', 4, 4, 100);
  copyFileSync(process.env.FAKE_SRC, out);
  process.exit(0);
} else if (mode === 'fail') {
  console.log('[INFO] starting');
  console.error('✗ Error: composition timeline not found after 45s');
  process.exit(3);
} else if (mode === 'hang') {
  const child = spawn('sleep', ['300'], { stdio: 'ignore' });
  writeFileSync(process.env.FAKE_PIDFILE, String(child.pid));
  progress('capture', 1, 100, 21);
  setInterval(() => {}, 1000);
}
