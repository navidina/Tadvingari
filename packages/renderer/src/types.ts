import type { Quality } from '@tadvingari/shared';

export interface RenderProgress {
  /** 0..100 */
  progress: number;
  /** Renderer stage, e.g. 'preparing' | 'capture' | 'encode' | 'assemble' | 'done'. */
  stage?: string;
  frame?: number;
  totalFrames?: number;
}

/** HyperFrames encoder presets (`--quality`): draft (fast, larger CRF), looks (default), delivery (high). */
export type EncoderPreset = 'draft' | 'looks' | 'delivery';

export interface RenderOptions {
  /** Absolute path of the mp4 to produce. */
  outFile: string;
  /**
   * Target quality. The frame size comes from the composition (the composer sizes it for this
   * quality); the renderer verifies the output height/width after the render.
   */
  quality: Quality;
  /** Default 30. */
  fps?: number;
  /** Encoder preset (default 'looks'). */
  encoder?: EncoderPreset;
  onProgress?: (p: RenderProgress) => void;
  /** Abort the render (kills the child process group). */
  signal?: AbortSignal;
  /** Hard timeout in ms. */
  timeoutMs?: number;
}

export interface RenderResult {
  outFile: string;
  durationSec: number;
  renderMs: number;
  width: number | null;
  height: number | null;
  hasAudio: boolean;
  sizeBytes: number;
}

/** Renders a HyperFrames project directory (containing index.html) to a video file. */
export interface Renderer {
  readonly name: string;
  render(projectDir: string, opts: RenderOptions): Promise<RenderResult>;
}

export interface HyperFramesRendererOptions {
  /** Path to chrome-headless-shell (HYPERFRAMES_BROWSER_PATH). */
  browserPath?: string;
  /** Path to the hyperframes CLI entry; defaults to the bundled `hyperframes` package bin. */
  cliPath?: string;
  /** Node executable used to run the CLI (default: the current process' node). */
  nodePath?: string;
  /** Extra env for the child process (telemetry/update-check are always disabled). */
  env?: Record<string, string>;
  /** Parallel capture workers per render (`--workers`, default 'auto'). */
  workers?: number | 'auto';
  /**
   * Let renders run side by side (HYPERFRAMES_RENDER_LOCK=off, default true). Concurrency is
   * bounded by the worker's queue concurrency instead of the CLI's per-account lock.
   */
  parallel?: boolean;
  /** Default hard timeout (ms) when a render passes none (default 30 min). */
  defaultTimeoutMs?: number;
  /** Characters of CLI output kept for error reports (default 64 KiB). */
  logTailChars?: number;
}

export interface MediaProbe {
  durationSec: number;
  sizeBytes: number;
  formatName: string;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number | null;
  height: number | null;
  fps: number | null;
  /** Display rotation in degrees (phone videos). */
  rotation: number;
  videoCodec: string | null;
  audioCodec: string | null;
}

export interface SilenceOptions {
  /** dB threshold below which audio counts as silence (default -35). */
  thresholdDb?: number;
  /** Minimum silence length in seconds (default 0.6). */
  minSilenceSec?: number;
  signal?: AbortSignal;
}

export interface SilenceRange {
  start: number;
  end: number;
}

export interface KeepRangeOptions {
  /** Seconds of each silence kept next to speech on both sides (default 0.15). */
  padding?: number;
  /** Silences shorter than this after padding are not cut (default 0.25). */
  minCutSec?: number;
}

export interface ExtractAudioOptions {
  format?: 'wav' | 'mp3' | 'm4a';
  /** Default 16000 (STT friendly). */
  sampleRate?: number;
  /** Default true. */
  mono?: boolean;
  signal?: AbortSignal;
}

export interface ThumbnailOptions {
  /** Timestamp to grab (default: 10 % into the video, max 3 s). */
  atSec?: number;
  width?: number;
  format?: 'jpg' | 'png' | 'webp';
  signal?: AbortSignal;
}

export interface FfmpegOptions {
  signal?: AbortSignal;
}
