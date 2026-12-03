import { z } from 'zod';
import { aspectSchema, type Aspect, DEFAULT_FONT_FAMILY } from './media';

/*
 * ProjectDoc — the editor's document model. Persisted as jsonb in `project_versions.doc`,
 * compiled to a HyperFrames project by @tadvingari/composer. All times are in seconds.
 * Interfaces are the source of truth; each zod schema is annotated with `z.ZodType<Interface>`
 * so the two can never drift apart.
 */

export const PROJECT_SCHEMA_VERSION = 1 as const;

/** Upper bounds to keep documents sane (validated on save). */
export const PROJECT_LIMITS = {
  maxDurationSec: 60 * 60,
  maxTracks: 32,
  maxClipsPerTrack: 500,
  maxCaptionSegments: 5000,
  maxTextLength: 2000,
  /** Caption style params (`captions.params`): max keys, key length and string value length. */
  maxCaptionParams: 40,
  maxCaptionParamKeyLength: 64,
  maxCaptionParamValueLength: 500,
} as const;

// ---------------------------------------------------------------------------
// Words & captions
// ---------------------------------------------------------------------------

export interface Word {
  text: string;
  start: number;
  end: number;
  confidence?: number;
}

export interface CaptionSegment {
  id: string;
  start: number;
  end: number;
  words: Word[];
}

const seconds = z.number().finite().min(0);

export const wordSchema: z.ZodType<Word> = z
  .object({
    text: z.string(),
    start: seconds,
    end: seconds,
    confidence: z.number().min(0).max(1).optional(),
  })
  .refine((w) => w.end >= w.start, { message: 'word end must be >= start', path: ['end'] });

export const captionSegmentSchema: z.ZodType<CaptionSegment> = z
  .object({
    id: z.string().min(1),
    start: seconds,
    end: seconds,
    words: z.array(wordSchema),
  })
  .refine((s) => s.end >= s.start, { message: 'segment end must be >= start', path: ['end'] });

export const CAPTION_POSITIONS = ['bottom', 'center', 'top'] as const;
export type CaptionPosition = (typeof CAPTION_POSITIONS)[number];

export interface CaptionsConfig {
  styleId: string;
  segments: CaptionSegment[];
  position: CaptionPosition;
  fontScale: number;
  highlightColor?: string;
  enabled: boolean;
  /**
   * Overrides of the caption style's template params (colour, font, words per line…), keyed by
   * the style's `meta.params[].key`. Optional: documents saved before it existed still parse.
   * Keys the style does not declare are ignored by the composer.
   */
  params?: Record<string, MotionParamValue>;
}

/** `captions.params`: a bounded record of scalar template params. */
export const captionParamsSchema: z.ZodType<Record<string, MotionParamValue>> = z
  .record(
    z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'param keys are identifiers').max(PROJECT_LIMITS.maxCaptionParamKeyLength),
    z.union([z.string().max(PROJECT_LIMITS.maxCaptionParamValueLength), z.number().finite(), z.boolean()]),
  )
  .refine((r) => Object.keys(r).length <= PROJECT_LIMITS.maxCaptionParams, { message: `at most ${PROJECT_LIMITS.maxCaptionParams} caption params` });

export const captionsConfigSchema: z.ZodType<CaptionsConfig> = z.object({
  styleId: z.string().min(1),
  segments: z.array(captionSegmentSchema).max(PROJECT_LIMITS.maxCaptionSegments),
  position: z.enum(CAPTION_POSITIONS),
  fontScale: z.number().min(0.25).max(4),
  highlightColor: z.string().optional(),
  enabled: z.boolean(),
  params: captionParamsSchema.optional(),
});

// ---------------------------------------------------------------------------
// Transforms, transitions, text style
// ---------------------------------------------------------------------------

/** x,y are % of frame (50/50 = centre); scale 1 = natural; rotation degrees; opacity 0..1. */
export interface Transform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
}

export const transformSchema: z.ZodType<Transform> = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  scale: z.number().finite().min(0),
  rotation: z.number().finite(),
  opacity: z.number().min(0).max(1),
});

export const DEFAULT_TRANSFORM: Readonly<Transform> = Object.freeze({ x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 });

export const TRANSITION_TYPES = ['none', 'fade', 'slide-left', 'slide-right', 'slide-up', 'zoom', 'blur', 'wipe'] as const;
export type TransitionType = (typeof TRANSITION_TYPES)[number];

export interface Transition {
  type: TransitionType;
  duration: number;
}

export const transitionSchema: z.ZodType<Transition> = z.object({
  type: z.enum(TRANSITION_TYPES),
  duration: z.number().min(0).max(10),
});

export const TRANSITION_LABELS_FA: Record<TransitionType, string> = {
  none: 'بدون ترنزیشن',
  fade: 'محو شدن',
  'slide-left': 'لغزش به چپ',
  'slide-right': 'لغزش به راست',
  'slide-up': 'لغزش به بالا',
  zoom: 'زوم',
  blur: 'تاری',
  wipe: 'پاک‌شدن',
};

export const TEXT_ALIGNS = ['right', 'center', 'left'] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];

/**
 * Style of a free text clip. `fontSize` is in px relative to a 1080px-wide frame (composer
 * scales for other sizes). `fontFamily` is a built-in family name or a custom family whose
 * woff2 is supplied via `fontAssetId` (brand kit fonts).
 */
export interface TextStyle {
  fontFamily: string;
  fontAssetId?: string | null;
  fontSize: number;
  fontWeight: number;
  color: string;
  background?: string | null;
  align: TextAlign;
  lineHeight: number;
  letterSpacing?: number;
  stroke?: { color: string; width: number } | null;
  shadow?: string | null;
}

export const textStyleSchema: z.ZodType<TextStyle> = z.object({
  fontFamily: z.string().min(1).max(64),
  fontAssetId: z.string().nullable().optional(),
  fontSize: z.number().min(4).max(600),
  fontWeight: z.number().int().min(100).max(900),
  color: z.string().min(1),
  background: z.string().nullable().optional(),
  align: z.enum(TEXT_ALIGNS),
  lineHeight: z.number().min(0.5).max(4),
  letterSpacing: z.number().min(-50).max(200).optional(),
  stroke: z.object({ color: z.string(), width: z.number().min(0).max(50) }).nullable().optional(),
  shadow: z.string().nullable().optional(),
});

export const DEFAULT_TEXT_STYLE: Readonly<TextStyle> = Object.freeze({
  fontFamily: DEFAULT_FONT_FAMILY,
  fontSize: 72,
  fontWeight: 700,
  color: '#ffffff',
  background: null,
  align: 'center',
  lineHeight: 1.4,
});

// ---------------------------------------------------------------------------
// Clips & tracks
// ---------------------------------------------------------------------------

export interface ClipBase {
  id: string;
  start: number;
  duration: number;
  transitionIn?: Transition;
  transitionOut?: Transition;
}

export const FIT_MODES = ['cover', 'contain'] as const;
export type FitMode = (typeof FIT_MODES)[number];

export interface VideoClip extends ClipBase {
  kind: 'video';
  assetId: string;
  mediaStart: number;
  speed: number;
  volume: number;
  fit: FitMode;
  transform: Transform;
}

export interface ImageClip extends ClipBase {
  kind: 'image';
  assetId: string;
  fit: FitMode;
  transform: Transform;
  kenBurns?: boolean;
}

export interface AudioClip extends ClipBase {
  kind: 'audio';
  assetId: string;
  mediaStart: number;
  speed: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  /**
   * Independent audio (voice-over, narration) that silence cuts must not chop: only its start is
   * moved onto the cut timeline and it plays in one piece. Media cut together with the footage
   * (the original sound, a dub aligned with it) leaves this unset.
   */
  ignoreCuts?: boolean;
}

export interface TextClip extends ClipBase {
  kind: 'text';
  text: string;
  style: TextStyle;
  /** Animation preset id (see templates' motion presets), 'none' for static. */
  animation: string;
  transform: Transform;
}

export type MotionParamValue = string | number | boolean;

export interface MotionClip extends ClipBase {
  kind: 'motion';
  templateId: string;
  params: Record<string, MotionParamValue>;
}

export type Clip = VideoClip | ImageClip | AudioClip | TextClip | MotionClip;
export type ClipKind = Clip['kind'];
export const CLIP_KINDS = ['video', 'image', 'audio', 'text', 'motion'] as const satisfies readonly ClipKind[];

const clipBaseShape = {
  id: z.string().min(1),
  start: seconds,
  duration: z.number().finite().positive(),
  transitionIn: transitionSchema.optional(),
  transitionOut: transitionSchema.optional(),
};

const speedSchema = z.number().min(0.1).max(16);
const volumeSchema = z.number().min(0).max(4);

export const videoClipSchema: z.ZodType<VideoClip> = z.object({
  ...clipBaseShape,
  kind: z.literal('video'),
  assetId: z.string().min(1),
  mediaStart: seconds,
  speed: speedSchema,
  volume: volumeSchema,
  fit: z.enum(FIT_MODES),
  transform: transformSchema,
});

export const imageClipSchema: z.ZodType<ImageClip> = z.object({
  ...clipBaseShape,
  kind: z.literal('image'),
  assetId: z.string().min(1),
  fit: z.enum(FIT_MODES),
  transform: transformSchema,
  kenBurns: z.boolean().optional(),
});

export const audioClipSchema: z.ZodType<AudioClip> = z.object({
  ...clipBaseShape,
  kind: z.literal('audio'),
  assetId: z.string().min(1),
  mediaStart: seconds,
  speed: speedSchema,
  volume: volumeSchema,
  fadeIn: seconds,
  fadeOut: seconds,
  ignoreCuts: z.boolean().optional(),
});

export const textClipSchema: z.ZodType<TextClip> = z.object({
  ...clipBaseShape,
  kind: z.literal('text'),
  text: z.string().max(PROJECT_LIMITS.maxTextLength),
  style: textStyleSchema,
  animation: z.string().min(1),
  transform: transformSchema,
});

export const motionParamValueSchema: z.ZodType<MotionParamValue> = z.union([z.string(), z.number(), z.boolean()]);

export const motionClipSchema: z.ZodType<MotionClip> = z.object({
  ...clipBaseShape,
  kind: z.literal('motion'),
  templateId: z.string().min(1),
  params: z.record(z.string(), motionParamValueSchema),
});

/** Validates any clip; dispatches on `kind`. */
export const clipSchema: z.ZodType<Clip> = z.union([
  videoClipSchema,
  imageClipSchema,
  audioClipSchema,
  textClipSchema,
  motionClipSchema,
]);

export const TRACK_KINDS = ['video', 'image', 'audio', 'text', 'motion'] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];

export interface Track {
  id: string;
  kind: TrackKind;
  clips: Clip[];
  muted?: boolean;
  hidden?: boolean;
  locked?: boolean;
}

export const trackSchema: z.ZodType<Track> = z
  .object({
    id: z.string().min(1),
    kind: z.enum(TRACK_KINDS),
    clips: z.array(clipSchema).max(PROJECT_LIMITS.maxClipsPerTrack),
    muted: z.boolean().optional(),
    hidden: z.boolean().optional(),
    locked: z.boolean().optional(),
  })
  .superRefine((track, ctx) => {
    track.clips.forEach((clip, i) => {
      if (!isClipAllowedOnTrack(track.kind, clip.kind)) {
        ctx.addIssue({
          code: 'custom',
          message: `clip kind '${clip.kind}' is not allowed on a '${track.kind}' track`,
          path: ['clips', i, 'kind'],
        });
      }
    });
  });

/** A video track may also hold images (b-roll); every other track holds its own kind only. */
export function isClipAllowedOnTrack(trackKind: TrackKind, clipKind: ClipKind): boolean {
  if (trackKind === clipKind) return true;
  return trackKind === 'video' && clipKind === 'image';
}

// ---------------------------------------------------------------------------
// ProjectDoc
// ---------------------------------------------------------------------------

export interface CutRange {
  start: number;
  end: number;
}

export interface ProjectDoc {
  schemaVersion: 1;
  aspect: Aspect;
  fps: 30;
  /** seconds */
  duration: number;
  /** css color */
  background: string;
  /** array order = z-order (last = front) */
  tracks: Track[];
  captions?: CaptionsConfig;
  /** removed ranges (silence cut) applied to source media */
  cuts?: CutRange[];
  brandKitId?: string | null;
}

export const cutRangeSchema: z.ZodType<CutRange> = z
  .object({ start: seconds, end: seconds })
  .refine((c) => c.end > c.start, { message: 'cut end must be > start', path: ['end'] });

export const projectDocSchema: z.ZodType<ProjectDoc> = z.object({
  schemaVersion: z.literal(PROJECT_SCHEMA_VERSION),
  aspect: aspectSchema,
  fps: z.literal(30),
  duration: z.number().finite().min(0).max(PROJECT_LIMITS.maxDurationSec),
  background: z.string().min(1).max(64),
  tracks: z.array(trackSchema).max(PROJECT_LIMITS.maxTracks),
  captions: captionsConfigSchema.optional(),
  cuts: z.array(cutRangeSchema).optional(),
  brandKitId: z.string().nullable().optional(),
});

/** A brand-new, empty project document. */
export function emptyProjectDoc(aspect: Aspect = '9:16'): ProjectDoc {
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    aspect,
    fps: 30,
    duration: 0,
    background: '#000000',
    tracks: [],
  };
}

/** End time of the last clip on any track (seconds). */
export function computeContentDuration(doc: Pick<ProjectDoc, 'tracks'>): number {
  let end = 0;
  for (const track of doc.tracks) {
    for (const clip of track.clips) end = Math.max(end, clip.start + clip.duration);
  }
  return end;
}

/** All asset ids referenced by a document (video/image/audio clips + custom fonts). */
export function collectAssetIds(doc: ProjectDoc): string[] {
  const ids = new Set<string>();
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      if (clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'audio') ids.add(clip.assetId);
      if (clip.kind === 'text' && clip.style.fontAssetId) ids.add(clip.style.fontAssetId);
    }
  }
  return [...ids];
}

/** Flattened caption words in time order. */
export function captionWords(doc: ProjectDoc): Word[] {
  return (doc.captions?.segments ?? []).flatMap((s) => s.words);
}

/** Parse + validate unknown JSON into a ProjectDoc (throws ZodError). */
export function parseProjectDoc(input: unknown): ProjectDoc {
  return projectDocSchema.parse(input);
}
