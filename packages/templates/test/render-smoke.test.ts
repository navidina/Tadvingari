/*
 * Real render smoke test: every caption style and motion-text template is rendered with the
 * hyperframes CLI in a minimal offline project (local gsap.min.js + bundled Vazirmatn), a frame is
 * extracted with ffmpeg and checked to be non-blank and different from the bare background.
 *
 * Skip with SKIP_RENDER=1. Set WRITE_CONTACT_SHEET=1 to refresh
 * docs/templates/captions-motion-contact-sheet.png from the rendered frames.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Aspect } from '@tadvingari/shared';
import { captionTemplates, motionTemplates } from '../src/index';
import type { TemplateDef } from '../src/types';
import { BROWSER_PATH, PKG_DIR, buildProject, contactSheet, extractFrame, framePixels, renderProject, stddev } from './harness';

const NO_BROWSER = !existsSync(BROWSER_PATH);
const SKIP = process.env.SKIP_RENDER === '1' || NO_BROWSER;
if (NO_BROWSER && process.env.SKIP_RENDER !== '1') console.warn(`render smoke skipped: no browser at ${BROWSER_PATH}`);

const START = 0.5;
const work = mkdtempSync(join(tmpdir(), 'tadv-render-smoke-'));
const showcase: string[] = [];

function durationOf(def: TemplateDef): number {
  return def.meta.kind === 'caption' ? 4.5 : Math.min(4, def.meta.defaultDuration);
}

/** A moment where the template is fully on screen. */
function showcaseTime(def: TemplateDef): number {
  if (def.meta.kind === 'caption') return START + 1.9;
  const d = durationOf(def);
  if (def.meta.id === 'motion.follow-cta') return START + d * 0.62;
  return START + d * 0.55;
}

async function smoke(def: TemplateDef, aspect: Aspect): Promise<string> {
  const dir = join(work, `${def.meta.id}-${aspect.replace(':', 'x')}`);
  const duration = durationOf(def);
  buildProject(def, dir, { aspect, quality: '720p', start: START, duration, total: START + duration + 0.2 });
  const r = await renderProject(dir);
  expect(r.ok, `render failed (${r.code}):\n${r.output.slice(-3000)}`).toBe(true);
  expect(statSync(r.file).size).toBeGreaterThan(10_000);

  const t = showcaseTime(def);
  const before = await framePixels(r.file, 0.2, 180, 320);
  const during = await framePixels(r.file, t, 180, 320);
  expect(stddev(during)).toBeGreaterThan(4);
  let changed = 0;
  for (let i = 0; i < before.length; i++) if (Math.abs(before[i]! - during[i]!) > 30) changed++;
  // The template must visibly draw something over the background (> 0.1 % of the frame).
  expect(changed, `${def.meta.id} drew ${changed} changed pixels`).toBeGreaterThan(before.length * 0.001);

  const png = join(work, `${def.meta.id}-${aspect.replace(':', 'x')}.png`);
  await extractFrame(r.file, t, png);
  expect(existsSync(png)).toBe(true);
  return png;
}

describe.skipIf(SKIP)('render smoke (hyperframes CLI)', () => {
  afterAll(async () => {
    if (process.env.WRITE_CONTACT_SHEET === '1' && showcase.length === 20) {
      const sheet = join(work, 'sheet.png');
      await contactSheet(showcase, sheet, 5);
      const out = resolve(PKG_DIR, '../../docs/templates');
      mkdirSync(out, { recursive: true });
      copyFileSync(sheet, join(out, 'captions-motion-contact-sheet.png'));
    }
    if (process.env.KEEP_RENDER_SMOKE !== '1') rmSync(work, { recursive: true, force: true });
    else console.log(`render smoke output kept in ${work}`);
  });

  for (const def of [...captionTemplates, ...motionTemplates]) {
    it(`${def.meta.id} renders 9:16`, async () => {
      showcase.push(await smoke(def, '9:16'));
    }, 240_000);
  }

  it('caption.karaoke renders 16:9', async () => {
    await smoke(captionTemplates[0]!, '16:9');
  }, 240_000);

  it('motion.price-tag renders 1:1', async () => {
    await smoke(motionTemplates.find((d) => d.meta.id === 'motion.price-tag')!, '1:1');
  }, 240_000);
});
