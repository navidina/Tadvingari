import type { Aspect, CaptionPosition, CaptionSegment, MotionParamValue, Quality, TemplateMeta } from '@tadvingari/shared';

/** Brand kit values a template may use (logo, palette, fonts). */
export interface TemplateBrand {
  colors: string[];
  logoUrl?: string | null;
  headingFontFamily?: string | null;
  bodyFontFamily?: string | null;
}

/** Caption data passed to `kind: 'caption'` templates. Times are relative to the clip start. */
export interface TemplateCaptions {
  segments: CaptionSegment[];
  position: CaptionPosition;
  fontScale: number;
  highlightColor?: string;
}

export interface TemplateRenderContext {
  /**
   * Unique, CSS/DOM-safe id of this instance (e.g. `m_ab12cd`). Templates MUST scope every
   * selector and element id with it so several instances can coexist in one composition.
   */
  instanceId: string;
  /** Resolved params: template defaults merged with the clip's params. */
  params: Record<string, MotionParamValue>;
  aspect: Aspect;
  quality: Quality;
  /** Output frame size in px. */
  width: number;
  height: number;
  /** Clip start on the project timeline (seconds). The script positions tweens relative to it. */
  start: number;
  /** Clip duration (seconds). */
  duration: number;
  /**
   * Name of the JS variable holding the GSAP timeline the template's script must append to,
   * e.g. `tl`. Scripts must use only this variable plus the global `gsap`.
   */
  timelineVar: string;
  /** Default font family for text (Vazirmatn unless a brand font is set). */
  fontFamily: string;
  /** Present for caption templates. */
  captions?: TemplateCaptions;
  brand?: TemplateBrand;
  /** Resolve an asset id (from an `image` param) to a URL/path usable in the composition. */
  resolveAsset: (assetId: string) => string;
}

/** Output fragments the composer stitches into the composition. */
export interface TemplateOutput {
  /** Markup placed inside the instance's container element. */
  html: string;
  /** CSS (already scoped with `instanceId`). */
  css: string;
  /** JS appended after the timeline variable is created; must only add tweens to `timelineVar`. */
  script: string;
  /** Built-in font families the output uses (composer bundles their woff2 files). */
  fonts?: string[];
}

export interface TemplateDef {
  meta: TemplateMeta;
  render(ctx: TemplateRenderContext): TemplateOutput;
}
