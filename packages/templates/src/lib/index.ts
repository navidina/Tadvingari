/**
 * Shared template helpers (`@tadvingari/templates/lib`): font registry, CSS/colour safety, param
 * builders/readers, layout/safe areas, Persian text helpers, caption engine and motion builder.
 */
export * from './fonts';
export * from './css';
export * from './params';
export * from './layout';
export * from './text';
export * from './effects';
export * from './icons';
export * from './instance';
export {
  countLines,
  defineCaptionStyle,
  groupCaptionWords,
  groupDirection,
  sampleCaptionSegments,
  SAMPLE_CAPTION_TEXT,
  type CaptionEnv,
  type CaptionGroupOut,
  type CaptionLayout,
  type CaptionStyleSpec,
  type CaptionWordOut,
  type GroupingOptions,
} from './captions';
export { defineMotion, seededRandom, type MotionEnv, type MotionParts, type MotionSpec } from './motion';
