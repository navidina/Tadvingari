/**
 * @tadvingari/composer — ProjectDoc → HyperFrames project. Isomorphic (browser preview + worker).
 * Node-only helpers (writing the directory, resolving bundled gsap/fonts/runtime) are in
 * `@tadvingari/composer/node`.
 */
export * from './types';
export {
  compileProject,
  DEFAULT_COMPOSITION_ID,
  FALLBACK_CAPTION_STYLE,
  GSAP_PROJECT_PATH,
  MAX_GAIN,
  RUNTIME_PROJECT_PATH,
  TIMELINE_VAR,
} from './compile';
export {
  applyCutsToDoc,
  keepRanges,
  MIN_CLIP_SEC,
  normalizeCuts,
  remapCaptionSegments,
  remapTime,
  totalCutDuration,
} from './cuts';
export {
  effectiveTransitionDuration,
  isTextAnimationId,
  TEXT_ANIMATION_IDS,
  TEXT_ANIMATION_LABELS_FA,
  type TextAnimationId,
} from './animations';
export { WATERMARK_ELEMENT_ID, WATERMARK_TEXT } from './watermark';
export {
  buildPreviewDocument,
  previewDependencies,
  PREVIEW_PLAYER_SCRIPT,
  PREVIEW_RUNTIME_SCRIPT,
  type PreviewDocument,
  type PreviewOptions,
} from './preview';
export {
  BRAND_LOGO_CLIP_ID,
  BRAND_LOGO_TRACK_ID,
  brandFontFaces,
  brandFontFamily,
  brandFromKit,
  builtinFontFamily,
  LOGO_POSITION_XY,
  LOGO_POSITIONS,
  withLogoOverlay,
  type BrandKitLike,
  type LogoOverlay,
  type LogoPosition,
} from './brand';
