/** Pixel geometry of the timeline (kept in one place so pointer math and rendering agree). */
export const HEADER_WIDTH = 204;
export const RULER_HEIGHT = 30;
export const CAPTION_ROW_HEIGHT = 24;
export const ROW_HEIGHT = 50;
export const NEW_TRACK_ZONE_HEIGHT = 44;
/** Pixels the pointer must travel before a press becomes a drag. */
export const DRAG_THRESHOLD_PX = 4;
/** Extra seconds of empty timeline after the last clip (room to drop/extend). */
export const TAIL_SECONDS = 10;
/** Auto-scroll band at the edges of the track area while dragging. */
export const AUTOSCROLL_EDGE_PX = 48;

/**
 * Display rows list tracks front-most first; `doc.tracks` is back-to-front (z-order). Converts a
 * display row to the `doc.tracks` index (and back: the mapping is its own inverse).
 */
export function trackIndexForRow(row: number, trackCount: number): number {
  return trackCount - 1 - row;
}

/** Row a dragged track header lands on: the row under the pointer, clamped to the track rows. */
export function reorderTargetRow(rowUnderPointer: number, trackCount: number): number {
  return Math.max(0, Math.min(trackCount - 1, rowUnderPointer));
}

/** Y (px from the top of the first track row) of the insertion line while reordering. */
export function reorderIndicatorY(fromRow: number, toRow: number, rowHeight = ROW_HEIGHT): number {
  return (toRow > fromRow ? toRow + 1 : toRow) * rowHeight;
}
