/** Timeline constants shared by the pure operations and the UI. All times are seconds. */

export const TIMELINE_FPS = 30;
/** One frame (seconds). */
export const FRAME = 1 / TIMELINE_FPS;
/** Shortest clip the editor allows (3 frames). */
export const MIN_CLIP_DURATION = 0.1;
/** Speed range exposed to users (the document schema allows a wider range). */
export const SPEED_MIN = 0.25;
export const SPEED_MAX = 4;
/** Volume range exposed in the inspector (1 = 100 %). */
export const VOLUME_MAX = 2;
/** Maximum transition length (matches `transitionSchema`). */
export const TRANSITION_MAX = 10;
/** Default duration (seconds) for clips that have no intrinsic length (image, text). */
export const DEFAULT_STILL_DURATION = 3;
/** Comparison tolerance for floating point times. */
export const EPS = 1e-6;
/** Default snap distance in pixels (converted to seconds with the current zoom). */
export const SNAP_THRESHOLD_PX = 8;
/** Zoom range in pixels per second. */
export const ZOOM_MIN = 4;
export const ZOOM_MAX = 480;
export const ZOOM_DEFAULT = 60;
/** Maximum number of undo steps kept in memory. */
export const HISTORY_LIMIT = 200;
