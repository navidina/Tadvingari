import { expect, test, type Locator, type Page } from '@playwright/test';

/*
 * Timeline editor E2E on the dev playground (/timeline-playground; enabled in production builds
 * only with TADV_ENABLE_DEV_PAGES=1, which playwright.config.ts sets for its web server).
 * Demo document (see src/app/(dev)/timeline-playground/demo-data.ts), playhead at 3 s:
 *   trk-video  clip-interview 0–8, clip-broll 8–13
 *   trk-image  clip-logo 2–6
 *   trk-text   clip-title 1–5
 *   trk-motion clip-motion 9–13
 *   trk-audio  clip-music 0–16
 */

const clip = (page: Page, id: string) => page.locator(`[data-clip-id="${id}"]`);
const lane = (page: Page, trackId: string) => page.locator(`[data-lane="${trackId}"]`);

async function pxPerSec(page: Page): Promise<number> {
  return Number(await page.getByTestId('timeline-scroll').getAttribute('data-px-per-sec'));
}

async function num(locator: Locator, attr: 'data-start' | 'data-duration'): Promise<number> {
  return Number(await locator.getAttribute(attr));
}

/** X (page coordinates) of timeline time `t` on a lane. */
async function xAt(page: Page, trackId: string, t: number): Promise<number> {
  const box = (await lane(page, trackId).boundingBox())!;
  return box.x + t * (await pxPerSec(page));
}

async function laneMidY(page: Page, trackId: string): Promise<number> {
  const box = (await lane(page, trackId).boundingBox())!;
  return box.y + box.height / 2;
}

/** Pointer drag in small steps (the timeline throttles pointer moves with requestAnimationFrame). */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
}

async function grab(page: Page, id: string, at: 'center' | 'start' | 'end' = 'center') {
  const box = (await clip(page, id).boundingBox())!;
  const x = at === 'center' ? box.x + box.width / 2 : at === 'start' ? box.x + 3 : box.x + box.width - 3;
  return { x, y: box.y + box.height / 2 };
}

test.beforeEach(async ({ page }) => {
  await page.goto('/timeline-playground');
  await expect(clip(page, 'clip-interview')).toBeVisible();
});

test('renders a Persian RTL editor with an LTR time axis', async ({ page }) => {
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByTestId('timeline-scroll')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByTestId('timeline-ruler')).toContainText('۰:۰۲');
  await expect(page.locator('[data-track-header="trk-video"]')).toContainText('ویدیو ۱');
  await expect(page.getByTestId('tl-timecode')).toContainText('۰۰:۰۳.۰');
  // time flows left → right: the later clip is to the right
  const a = (await clip(page, 'clip-interview').boundingBox())!;
  const b = (await clip(page, 'clip-broll').boundingBox())!;
  expect(b.x).toBeGreaterThan(a.x);
});

test('drags a clip in time and snaps to the edge of another clip', async ({ page }) => {
  const from = await grab(page, 'clip-motion');
  const pps = await pxPerSec(page);
  // 9 s → ~13.04 s: the start edge snaps to clip-broll's end at 13 s
  await drag(page, from, { x: from.x + 4.04 * pps, y: from.y });
  await expect(clip(page, 'clip-motion')).toHaveAttribute('data-start', '13');
  await expect(page.getByTestId('last-change')).toContainText('جابه‌جایی کلیپ');
});

test('moves frame-accurately with snapping off', async ({ page }) => {
  await page.getByTestId('tl-snap').click();
  await expect(page.getByTestId('tl-snap')).toHaveAttribute('aria-pressed', 'false');
  const from = await grab(page, 'clip-motion');
  const pps = await pxPerSec(page);
  await drag(page, from, { x: from.x + 1 * pps, y: from.y });
  const start = await num(clip(page, 'clip-motion'), 'data-start');
  expect(start).toBeCloseTo(10, 1);
  expect(Math.abs(start * 30 - Math.round(start * 30))).toBeLessThan(0.05); // on a frame
});

test('moves an image onto a compatible track, pushing following clips', async ({ page }) => {
  const from = await grab(page, 'clip-logo');
  const y = await laneMidY(page, 'trk-video');
  // drop at ~7.5 s on the video track: inside clip-interview (0–8) → placed right after it at 8 s,
  // and clip-broll is pushed to the end of the logo (12 s)
  const pps = await pxPerSec(page);
  await drag(page, from, { x: from.x + 5.5 * pps, y });
  await expect(clip(page, 'clip-logo')).toHaveAttribute('data-track-id', 'trk-video');
  await expect(clip(page, 'clip-logo')).toHaveAttribute('data-start', '8');
  await expect(clip(page, 'clip-broll')).toHaveAttribute('data-start', '12');
  // text cannot go to the video track: it stays on its own track
  const t = await grab(page, 'clip-title');
  await drag(page, t, { x: t.x, y });
  await expect(clip(page, 'clip-title')).toHaveAttribute('data-track-id', 'trk-text');
});

test('trims the end and the start of a clip', async ({ page }) => {
  const pps = await pxPerSec(page);
  await page.getByTestId('tl-snap').click();
  await clip(page, 'clip-interview').hover();
  const end = await grab(page, 'clip-interview', 'end');
  await drag(page, end, { x: end.x - 2 * pps, y: end.y });
  expect(await num(clip(page, 'clip-interview'), 'data-duration')).toBeCloseTo(6, 1);
  await expect(page.getByTestId('last-change')).toContainText('کوتاه‌کردن');

  // start edge of clip-broll (mediaStart 0) cannot extend left, but can trim right
  await clip(page, 'clip-broll').hover();
  const start = await grab(page, 'clip-broll', 'start');
  await drag(page, start, { x: start.x + 1 * pps, y: start.y });
  expect(await num(clip(page, 'clip-broll'), 'data-start')).toBeCloseTo(9, 1);
  expect(await num(clip(page, 'clip-broll'), 'data-duration')).toBeCloseTo(4, 1);
});

test('splits at the playhead with S and undoes/redoes with Ctrl+Z / Ctrl+Y', async ({ page }) => {
  const videoClips = page.locator('[data-lane="trk-video"] [data-clip-id]');
  await expect(videoClips).toHaveCount(2);
  // seek by clicking the ruler at 4 s
  const ruler = (await page.getByTestId('timeline-ruler').boundingBox())!;
  await page.mouse.click(await xAt(page, 'trk-video', 4), ruler.y + ruler.height / 2);
  await expect(page.getByTestId('tl-timecode')).toContainText('۰۰:۰۴.۰');
  await clip(page, 'clip-interview').click();
  await page.keyboard.press('s');
  await expect(videoClips).toHaveCount(3);
  expect(await num(clip(page, 'clip-interview'), 'data-duration')).toBeCloseTo(4, 2);
  // the right part is selected
  await expect(page.locator('[data-lane="trk-video"] [data-selected="true"]')).toHaveAttribute('data-start', '4');

  await page.keyboard.press('Control+z');
  await expect(videoClips).toHaveCount(2);
  expect(await num(clip(page, 'clip-interview'), 'data-duration')).toBe(8);
  await page.keyboard.press('Control+y');
  await expect(videoClips).toHaveCount(3);
});

test('keyboard: delete, ripple delete, nudge, select all and play', async ({ page }) => {
  await clip(page, 'clip-title').click();
  await page.keyboard.press('ArrowRight');
  expect(await num(clip(page, 'clip-title'), 'data-start')).toBeCloseTo(1 + 1 / 30, 3);
  await page.keyboard.press('Shift+ArrowRight');
  expect(await num(clip(page, 'clip-title'), 'data-start')).toBeCloseTo(2 + 1 / 30, 3);

  await page.keyboard.press('Delete');
  await expect(clip(page, 'clip-title')).toHaveCount(0);

  await clip(page, 'clip-interview').click();
  await page.keyboard.press('Shift+Delete');
  await expect(clip(page, 'clip-interview')).toHaveCount(0);
  await expect(clip(page, 'clip-broll')).toHaveAttribute('data-start', '0');

  await page.keyboard.press('Control+a');
  const selected = await page.locator('[data-clip-id][data-selected="true"]').count();
  expect(selected).toBe(await page.locator('[data-clip-id]').count());
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-clip-id][data-selected="true"]')).toHaveCount(0);

  await page.keyboard.press('Space');
  await expect(page.getByTestId('tl-play')).toHaveAttribute('aria-label', 'توقف');
  await page.keyboard.press('Space');
  await expect(page.getByTestId('tl-play')).toHaveAttribute('aria-label', 'پخش');
});

test('multi-select with Shift+click and marquee, then move together', async ({ page }) => {
  await clip(page, 'clip-title').click();
  await clip(page, 'clip-logo').click({ modifiers: ['Shift'] });
  await expect(page.locator('[data-clip-id][data-selected="true"]')).toHaveCount(2);
  await page.getByTestId('tl-snap').click();
  const pps = await pxPerSec(page);
  const from = await grab(page, 'clip-title');
  await drag(page, from, { x: from.x + 2 * pps, y: from.y });
  expect(await num(clip(page, 'clip-title'), 'data-start')).toBeCloseTo(3, 1);
  expect(await num(clip(page, 'clip-logo'), 'data-start')).toBeCloseTo(4, 1);

  // marquee over the empty part of the motion and text lanes around 14–15 s selects nothing,
  // a box from 8.5 s on the motion lane down to the video lane selects motion + b-roll
  await page.keyboard.press('Escape');
  const y0 = (await lane(page, 'trk-motion').boundingBox())!.y + 4;
  const y1 = await laneMidY(page, 'trk-video');
  await drag(page, { x: await xAt(page, 'trk-motion', 14.5), y: y0 }, { x: await xAt(page, 'trk-motion', 12), y: y1 });
  const ids = await page.locator('[data-clip-id][data-selected="true"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-clip-id')).sort());
  expect(ids).toEqual(['clip-broll', 'clip-motion']);
});

test('drops media from the library onto a track', async ({ page }) => {
  const target = lane(page, 'trk-image');
  const box = (await target.boundingBox())!;
  const pps = await pxPerSec(page);
  await page.getByTestId('library-item-asset-product').dragTo(target, { targetPosition: { x: 10.2 * pps, y: box.height / 2 } });
  const added = page.locator('[data-lane="trk-image"] [data-clip-id]');
  await expect(added).toHaveCount(2);
  const newClip = page.locator('[data-lane="trk-image"] [data-selected="true"]');
  expect(await num(newClip, 'data-start')).toBeCloseTo(10.2, 0);
  await expect(page.getByTestId('inspector-title')).toHaveText('عکس محصول');

  // audio dropped on the new-track zone creates an audio track
  const before = await page.locator('[data-lane]').count();
  await page.getByTestId('library-item-asset-voice').dragTo(page.getByTestId('new-track-zone'), { targetPosition: { x: 2 * pps, y: 10 } });
  await expect(page.locator('[data-lane]')).toHaveCount(before + 1);
});

test('inspector changes speed, transitions and text', async ({ page }) => {
  await clip(page, 'clip-broll').click();
  await page.getByRole('button', { name: '۲×' }).click();
  expect(await num(clip(page, 'clip-broll'), 'data-duration')).toBeCloseTo(2.5, 2);
  await page.getByTestId('inspector-transition-out').selectOption('zoom');
  await expect(page.getByTestId('inspector-transition-out')).toHaveValue('zoom');

  await clip(page, 'clip-title').click();
  await page.getByTestId('inspector-text').fill('حراج بزرگ');
  await expect(clip(page, 'clip-title')).toContainText('حراج بزرگ');
  const duration = page.getByTestId('inspector-duration');
  await duration.fill('۲٫۵');
  await duration.press('Enter');
  expect(await num(clip(page, 'clip-title'), 'data-duration')).toBe(2.5);
  // typing in the inspector must not trigger timeline shortcuts
  await page.getByTestId('inspector-text').press('Delete');
  await expect(clip(page, 'clip-title')).toHaveCount(1);
});

test('track controls: lock prevents edits, mute and hide toggle', async ({ page }) => {
  await page.getByRole('button', { name: 'قفل کردن متن ۱' }).click();
  await expect(page.getByRole('button', { name: 'باز کردن قفل متن ۱' })).toHaveAttribute('aria-pressed', 'true');
  const from = await grab(page, 'clip-title');
  await drag(page, from, { x: from.x + 100, y: from.y });
  await expect(clip(page, 'clip-title')).toHaveAttribute('data-start', '1');
  await expect(page.getByTestId('timeline-status')).toContainText('قفل');
  await page.getByRole('button', { name: 'بی‌صدا کردن صدا ۱' }).click();
  await expect(page.getByRole('button', { name: 'صدادار کردن صدا ۱' })).toBeVisible();
  await page.getByRole('button', { name: 'پنهان کردن تصویر ۱' }).click();
  await expect(page.getByRole('button', { name: 'نمایش تصویر ۱' })).toBeVisible();
});

test('zoom changes the time scale', async ({ page }) => {
  const before = (await clip(page, 'clip-interview').boundingBox())!.width;
  await page.getByTestId('tl-zoom-in').click();
  const after = (await clip(page, 'clip-interview').boundingBox())!.width;
  expect(after).toBeGreaterThan(before * 1.3);
  await page.getByTestId('tl-zoom-fit').click();
  const fit = (await clip(page, 'clip-interview').boundingBox())!.width;
  expect(fit).toBeLessThan(after);
});

test('virtualizes long timelines (only visible clips are in the DOM)', async ({ page }) => {
  await page.goto('/timeline-playground?stress=1');
  const stress = page.locator('[data-lane="trk-stress"] [data-clip-id]');
  await expect(stress.first()).toBeVisible();
  const rendered = await stress.count();
  expect(rendered).toBeGreaterThan(5);
  expect(rendered).toBeLessThan(60); // of 400
  await expect(page.locator('[data-clip-id="stress-399"]')).toHaveCount(0);
  // jump to the end: the last clips get rendered, the first ones are dropped
  await page.getByTestId('timeline-scroll').evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect(page.locator('[data-clip-id="stress-399"]')).toHaveCount(1);
  await expect(page.locator('[data-clip-id="stress-0"]')).toHaveCount(0);
});

const headerOrder = (page: Page) => page.locator('[data-track-header]').evaluateAll((els) => els.map((e) => e.getAttribute('data-track-header')));

test('reorders tracks by dragging the grip, with undo, and with ↑/↓ on the grip', async ({ page }) => {
  const initial = await headerOrder(page);
  expect(initial.at(-1)).toBe('trk-audio');
  const grip = page.locator('[data-track-grip="trk-audio"]');
  const g = (await grip.boundingBox())!;
  const top = (await page.locator(`[data-track-header="${initial[0]}"]`).boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2 + ((top.y + 10 - (g.y + g.height / 2)) * i) / 12);
    await page.waitForTimeout(16);
  }
  await expect(page.getByTestId('track-drop-indicator')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('track-drop-indicator')).toHaveCount(0);
  expect(await headerOrder(page)).toEqual(['trk-audio', ...initial.slice(0, -1)]);
  // The clips moved with their track.
  await expect(lane(page, 'trk-audio').locator('[data-clip-id="clip-music"]')).toBeVisible();

  await page.keyboard.press('Control+z');
  await expect.poll(() => headerOrder(page)).toEqual(initial);

  // Keyboard: the text track one row down (behind the image track), then back up.
  const textGrip = page.locator('[data-track-grip="trk-text"]');
  await textGrip.focus();
  await page.keyboard.press('ArrowDown');
  const i = initial.indexOf('trk-text');
  const swapped = [...initial];
  [swapped[i], swapped[i + 1]] = [swapped[i + 1]!, swapped[i]!];
  await expect.poll(() => headerOrder(page)).toEqual(swapped);
  await expect(textGrip).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => headerOrder(page)).toEqual(initial);

  // Escape cancels a drag.
  const v = (await page.locator('[data-track-grip="trk-video"]').boundingBox())!;
  await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2);
  await page.mouse.down();
  await page.mouse.move(v.x + v.width / 2, v.y - 60, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await headerOrder(page)).toEqual(initial);
});
