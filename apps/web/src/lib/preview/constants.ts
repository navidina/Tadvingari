/**
 * Where the in-browser preview loads the HyperFrames runtime, the `<hyperframes-player>` web
 * component, GSAP and the Persian fonts from. Files are copied into `public/hf-runtime/<version>/`
 * at build/dev start by `copy-static.ts` (see packages/composer/PREVIEW.md). The path carries the
 * pinned HyperFrames version so the files can be cached as immutable.
 */
export const HYPERFRAMES_VERSION = '0.10.10';

/** Base URL (same origin) passed to `buildPreviewDocument({ staticBaseUrl })`. Never a CDN. */
export const HF_STATIC_BASE = `/hf-runtime/${HYPERFRAMES_VERSION}`;

/** Classic script that registers the `<hyperframes-player>` custom element. */
export const HF_PLAYER_SCRIPT = `${HF_STATIC_BASE}/hyperframes-player.global.js`;

/** Same-origin runtime fallback for the player (`runtime-src`). */
export const HF_RUNTIME_SCRIPT = `${HF_STATIC_BASE}/hyperframe.runtime.iife.js`;

/** Debounce between an edit and recompiling the preview document. */
export const PREVIEW_RECOMPILE_MS = 220;
