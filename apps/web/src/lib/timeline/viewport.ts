import { ZOOM_MAX, ZOOM_MIN } from './constants';
import { clamp } from './time';

/** Horizontal mapping between time and pixels for the track area. */
export interface Viewport {
  /** pixels per second */
  pxPerSec: number;
  /** scroll offset in px */
  scrollLeft: number;
  /** visible width in px */
  width: number;
}

export const timeToPx = (t: number, pxPerSec: number): number => t * pxPerSec;
export const pxToTime = (px: number, pxPerSec: number): number => px / pxPerSec;

export function clampZoom(pxPerSec: number): number {
  return clamp(pxPerSec, ZOOM_MIN, ZOOM_MAX);
}

/**
 * Zoom by `factor` keeping the time under `anchorPx` (offset inside the visible area) fixed.
 * Returns the new pxPerSec and scrollLeft.
 */
export function zoomAt(view: Viewport, factor: number, anchorPx: number): { pxPerSec: number; scrollLeft: number } {
  const pxPerSec = clampZoom(view.pxPerSec * factor);
  const anchorTime = (view.scrollLeft + anchorPx) / view.pxPerSec;
  return { pxPerSec, scrollLeft: Math.max(0, anchorTime * pxPerSec - anchorPx) };
}

/** Zoom level that fits `duration` seconds in `width` px. */
export function fitZoom(duration: number, width: number): number {
  if (duration <= 0 || width <= 0) return clampZoom(60);
  return clampZoom((width * 0.92) / duration);
}

/** Visible time window with an overscan margin (for virtualization). */
export function visibleRange(view: Viewport, overscanPx = 200): { from: number; to: number } {
  return {
    from: Math.max(0, (view.scrollLeft - overscanPx) / view.pxPerSec),
    to: (view.scrollLeft + view.width + overscanPx) / view.pxPerSec,
  };
}

const TICK_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];

/** Major/minor tick spacing so labelled ticks are at least `minLabelPx` apart. */
export function tickSteps(pxPerSec: number, minLabelPx = 72): { major: number; minor: number } {
  const major = TICK_STEPS.find((s) => s * pxPerSec >= minLabelPx) ?? TICK_STEPS[TICK_STEPS.length - 1]!;
  const divisions = major >= 60 ? 6 : major === 15 || major === 30 ? 3 : major === 0.2 || major === 2 || major === 120 ? 4 : 5;
  return { major, minor: major / divisions };
}

export interface Tick {
  time: number;
  major: boolean;
}

/** Ticks in [from, to] (virtualized ruler). */
export function ticksInRange(from: number, to: number, pxPerSec: number): Tick[] {
  const { major, minor } = tickSteps(pxPerSec);
  const ticks: Tick[] = [];
  const first = Math.max(0, Math.floor(from / minor));
  const last = Math.ceil(to / minor);
  const ratio = Math.round(major / minor);
  for (let i = first; i <= last; i++) {
    const time = Math.round(i * minor * 1000) / 1000;
    ticks.push({ time, major: i % ratio === 0 });
  }
  return ticks;
}
