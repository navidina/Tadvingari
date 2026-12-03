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
