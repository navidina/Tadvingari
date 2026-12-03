import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CutRange } from '@tadvingari/shared';
import { runChecked } from './exec';
import type {
  ExtractAudioOptions,
  FfmpegOptions,
  KeepRangeOptions,
  MediaProbe,
  SilenceOptions,
  SilenceRange,
  ThumbnailOptions,
} from './types';

/*
 * ffmpeg/ffprobe utilities used by the worker (upload probe, thumbnails, STT audio, silence cut)
 * and by the render pipeline tests/benchmarks. Binaries come from FFMPEG_PATH/FFPROBE_PATH or PATH.
 */

export function ffmpegBin(): string {
  return process.env.FFMPEG_PATH || 'ffmpeg';
}

export function ffprobeBin(): string {
  return process.env.FFPROBE_PATH || 'ffprobe';
}

const EPS = 1e-6;

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function parseRate(rate: string | undefined): number | null {
  if (!rate) return null;
  const [a, b] = rate.split('/').map(Number);
  if (!a || !Number.isFinite(a)) return null;
  const v = b ? a / b : a;
  return Number.isFinite(v) && v > 0 ? Math.round(v * 1000) / 1000 : null;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  duration?: string;
  tags?: Record<string, string>;
  side_data_list?: { rotation?: number }[];
  disposition?: { attached_pic?: number };
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; size?: string; format_name?: string };
}

/** ffprobe a media file. Throws a ProcessError for unreadable files. */
export async function probe(file: string, opts: FfmpegOptions = {}): Promise<MediaProbe> {
  const res = await runChecked(
    ffprobeBin(),
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { signal: opts.signal, timeoutMs: 60_000 },
  );
  const data = JSON.parse(res.stdout) as FfprobeOutput;
  const streams = data.streams ?? [];
  // Cover art in audio files shows up as an attached-picture video stream: ignore it.
  const video = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const audio = streams.find((s) => s.codec_type === 'audio');
  let duration = Number(data.format?.duration);
  if (!Number.isFinite(duration)) duration = Math.max(Number(video?.duration) || 0, Number(audio?.duration) || 0);
  const rotationRaw = video?.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation ?? Number(video?.tags?.rotate ?? 0);
  const rotation = ((Math.round(Number(rotationRaw) || 0) % 360) + 360) % 360;
  let sizeBytes = Number(data.format?.size);
  if (!Number.isFinite(sizeBytes)) sizeBytes = (await stat(file)).size;
  return {
    durationSec: round3(duration || 0),
    sizeBytes,
    formatName: data.format?.format_name ?? '',
    hasVideo: !!video,
    hasAudio: !!audio,
    width: video?.width ?? null,
    height: video?.height ?? null,
    fps: parseRate(video?.avg_frame_rate) ?? parseRate(video?.r_frame_rate),
    rotation,
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
  };
}

/**
 * Real length of a media file from its packets (stream-copied into the null muxer: demuxed, not
 * decoded, so it is fast). The container's declared duration (what `probe` returns) is just a
 * header field: browser MediaRecorder WebM files often have none (probe → 0) and a crafted header
 * can claim 1 s for an hour of media. Returns 0 when no timed packet was found.
 */
export async function measureDuration(file: string, opts: FfmpegOptions & { timeoutMs?: number } = {}): Promise<number> {
  const res = await runChecked(
    ffmpegBin(),
    ['-v', 'error', '-nostdin', '-i', file, '-map', '0:v:0?', '-map', '0:a:0?', '-c', 'copy', '-f', 'null', '-progress', 'pipe:1', '-nostats', '-'],
    { signal: opts.signal, timeoutMs: opts.timeoutMs ?? 10 * 60_000 },
  );
  let us = 0;
  for (const m of res.stdout.matchAll(/^out_time_(?:us|ms)=(\d+)$/gm)) us = Math.max(us, Number(m[1]));
  return round3(us / 1e6);
}

/**
 * `probe` with `durationSec` = max(declared, measured) (see measureDuration), so plan limits and
 * token prices are computed from the real length. For timed media (video/audio) only.
 */
export async function probeMeasured(file: string, opts: FfmpegOptions = {}): Promise<MediaProbe> {
  const info = await probe(file, opts);
  if (!info.hasAudio && !info.hasVideo) return info;
  const measured = await measureDuration(file, opts);
  return measured > info.durationSec ? { ...info, durationSec: measured } : info;
}

/** Parse ffmpeg `silencedetect` stderr output into ranges (an open silence ends at `duration`). */
export function parseSilenceDetect(stderr: string, duration: number): SilenceRange[] {
  const out: SilenceRange[] = [];
  let open: number | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) {
      open = Math.max(0, Number(s[1]));
      continue;
    }
    const e = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (e && open !== null) {
      const end = Math.min(duration > 0 ? duration : Number.POSITIVE_INFINITY, Number(e[1]));
      if (end - open > EPS) out.push({ start: round3(open), end: round3(end) });
      open = null;
    }
  }
  if (open !== null && duration - open > EPS) out.push({ start: round3(open), end: round3(duration) });
  return out;
}

/** Detect silent ranges with ffmpeg `silencedetect`. Files without audio are entirely silent. */
export async function detectSilences(file: string, opts: SilenceOptions = {}): Promise<SilenceRange[]> {
  const info = await probe(file, opts);
  if (!info.hasAudio) return info.durationSec > 0 ? [{ start: 0, end: info.durationSec }] : [];
  const noise = opts.thresholdDb ?? -35;
  const minSec = opts.minSilenceSec ?? 0.6;
  const res = await runChecked(
    ffmpegBin(),
    ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', `silencedetect=noise=${noise}dB:d=${minSec}`, '-f', 'null', '-'],
    { signal: opts.signal, timeoutMs: Math.max(120_000, info.durationSec * 2000) },
  );
  return parseSilenceDetect(res.stderr, info.durationSec);
}

/**
 * Turn detected silences into ranges to remove: each silence shrinks by `padding` on both sides
 * (except at the very start/end of the media) and is dropped when shorter than `minCutSec`.
 */
export function silencesToCuts(silences: readonly SilenceRange[], duration: number, opts: KeepRangeOptions = {}): CutRange[] {
  const padding = Math.max(0, opts.padding ?? 0.15);
  const minCut = Math.max(0, opts.minCutSec ?? 0.25);
  const cuts: CutRange[] = [];
  for (const s of [...silences].sort((a, b) => a.start - b.start)) {
    const start = s.start <= EPS ? 0 : s.start + padding;
    const end = s.end >= duration - EPS ? duration : s.end - padding;
    if (end - start >= minCut) {
      const last = cuts[cuts.length - 1];
      if (last && start <= last.end) last.end = Math.max(last.end, round3(end));
      else cuts.push({ start: round3(start), end: round3(end) });
    }
  }
  return cuts;
}

/** Complement of `cuts` within [0, duration]: the ranges that are kept. */
export function cutsToKeepRanges(cuts: readonly CutRange[], duration: number): CutRange[] {
  const keep: CutRange[] = [];
  let cursor = 0;
  for (const c of [...cuts].sort((a, b) => a.start - b.start)) {
    if (c.start > cursor + EPS) keep.push({ start: round3(cursor), end: round3(Math.min(c.start, duration)) });
    cursor = Math.max(cursor, c.end);
    if (cursor >= duration) break;
  }
  if (duration - cursor > EPS) keep.push({ start: round3(cursor), end: round3(duration) });
  return keep.filter((k) => k.end - k.start > EPS);
}

/** Speech (kept) ranges for a media of `duration` given its silences (see `silencesToCuts`). */
export function computeKeepRanges(silences: readonly SilenceRange[], duration: number, opts: KeepRangeOptions = {}): CutRange[] {
  return cutsToKeepRanges(silencesToCuts(silences, duration, opts), duration);
}

/** Extract the audio track (default 16 kHz mono wav for STT). Returns `output`. */
export async function extractAudio(input: string, output: string, opts: ExtractAudioOptions = {}): Promise<string> {
  const format = opts.format ?? 'wav';
  const args = ['-hide_banner', '-nostats', '-y', '-i', input, '-vn', '-map', '0:a:0', '-ar', String(opts.sampleRate ?? 16000)];
  if (opts.mono ?? true) args.push('-ac', '1');
  if (format === 'wav') args.push('-c:a', 'pcm_s16le', '-f', 'wav');
  else if (format === 'mp3') args.push('-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3');
  else args.push('-c:a', 'aac', '-b:a', '128k', '-f', 'ipod');
  args.push(output);
  await runChecked(ffmpegBin(), args, { signal: opts.signal, timeoutMs: 15 * 60_000 });
  return output;
}

/** Grab a single frame as an image. Returns `output`. */
export async function makeThumbnail(input: string, output: string, opts: ThumbnailOptions = {}): Promise<string> {
  let at = opts.atSec;
  if (at === undefined) {
    const info = await probe(input, opts);
    at = Math.min(3, Math.max(0, info.durationSec * 0.1));
  }
  const format = opts.format ?? 'jpg';
  const vf = [`scale=${opts.width ?? 480}:-2`];
  const args = ['-hide_banner', '-nostats', '-y', '-ss', String(at), '-i', input, '-frames:v', '1', '-vf', vf.join(',')];
  if (format === 'jpg') args.push('-q:v', '3', '-f', 'image2');
  else if (format === 'webp') args.push('-c:v', 'libwebp', '-quality', '80', '-f', 'webp');
  else args.push('-f', 'image2', '-c:v', 'png');
  args.push(output);
  await runChecked(ffmpegBin(), args, { signal: opts.signal, timeoutMs: 60_000 });
  return output;
}

/**
 * Re-encode `input` keeping only `keep` ranges (frame-accurate trim + concat). Returns `output`.
 */
export async function cutVideo(input: string, keep: readonly CutRange[], output: string, opts: FfmpegOptions = {}): Promise<string> {
  const ranges = keep.filter((k) => k.end - k.start > EPS);
  if (!ranges.length) throw new Error('cutVideo: nothing to keep');
  const info = await probe(input, opts);
  const parts: string[] = [];
  const labels: string[] = [];
  ranges.forEach((r, i) => {
    if (info.hasVideo) {
      parts.push(`[0:v:0]trim=start=${r.start}:end=${r.end},setpts=PTS-STARTPTS[v${i}]`);
      labels.push(`[v${i}]`);
    }
    if (info.hasAudio) {
      parts.push(`[0:a:0]atrim=start=${r.start}:end=${r.end},asetpts=PTS-STARTPTS[a${i}]`);
      labels.push(`[a${i}]`);
    }
  });
  const v = info.hasVideo ? 1 : 0;
  const a = info.hasAudio ? 1 : 0;
  parts.push(`${labels.join('')}concat=n=${ranges.length}:v=${v}:a=${a}${v ? '[vout]' : ''}${a ? '[aout]' : ''}`);
  const args = ['-hide_banner', '-nostats', '-y', '-i', input, '-filter_complex', parts.join(';')];
  if (v) args.push('-map', '[vout]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p');
  if (a) args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '160k');
  args.push('-movflags', '+faststart', output);
  await runChecked(ffmpegBin(), args, { signal: opts.signal, timeoutMs: Math.max(5 * 60_000, info.durationSec * 10_000) });
  return output;
}

/** Produce a new media file with the given ranges removed (silence cut). Returns `output`. */
export async function applyCuts(input: string, output: string, cuts: CutRange[], opts: FfmpegOptions = {}): Promise<string> {
  const info = await probe(input, opts);
  return cutVideo(input, cutsToKeepRanges(cuts, info.durationSec), output, opts);
}

/**
 * Concatenate media files. Same-codec inputs are joined without re-encoding (`reencode: false`,
 * default); pass `reencode: true` for heterogeneous inputs of the same frame size.
 */
export async function concat(inputs: readonly string[], output: string, opts: FfmpegOptions & { reencode?: boolean } = {}): Promise<string> {
  if (!inputs.length) throw new Error('concat: no inputs');
  if (!opts.reencode) {
    const dir = await mkdtemp(join(tmpdir(), 'tadv-concat-'));
    try {
      const list = join(dir, 'list.txt');
      await writeFile(list, inputs.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n'));
      await runChecked(ffmpegBin(), ['-hide_banner', '-nostats', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', output], {
        signal: opts.signal,
        timeoutMs: 10 * 60_000,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    return output;
  }
  const infos = await Promise.all(inputs.map((f) => probe(f, opts)));
  const hasAudio = infos.every((i) => i.hasAudio);
  const args = ['-hide_banner', '-nostats', '-y'];
  for (const f of inputs) args.push('-i', f);
  const labels = inputs.map((_, i) => `[${i}:v:0]${hasAudio ? `[${i}:a:0]` : ''}`).join('');
  args.push('-filter_complex', `${labels}concat=n=${inputs.length}:v=1:a=${hasAudio ? 1 : 0}[v]${hasAudio ? '[a]' : ''}`);
  args.push('-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p');
  if (hasAudio) args.push('-map', '[a]', '-c:a', 'aac', '-b:a', '160k');
  args.push('-movflags', '+faststart', output);
  await runChecked(ffmpegBin(), args, { signal: opts.signal, timeoutMs: 30 * 60_000 });
  return output;
}

export interface MixInput {
  file: string;
  /** Linear gain (default 1). */
  volume?: number;
  /** Start offset in the mix (seconds, default 0). */
  delaySec?: number;
}

/** Mix several audio inputs into one track (e.g. voice-over + music for dubbing). Returns `output`. */
export async function mixAudio(inputs: readonly MixInput[], output: string, opts: FfmpegOptions & { durationSec?: number } = {}): Promise<string> {
  if (!inputs.length) throw new Error('mixAudio: no inputs');
  const args = ['-hide_banner', '-nostats', '-y'];
  for (const i of inputs) args.push('-i', i.file);
  const chains = inputs.map((inp, i) => {
    const delayMs = Math.max(0, Math.round((inp.delaySec ?? 0) * 1000));
    return `[${i}:a:0]volume=${inp.volume ?? 1},adelay=${delayMs}:all=1[m${i}]`;
  });
  const mix = `${inputs.map((_, i) => `[m${i}]`).join('')}amix=inputs=${inputs.length}:duration=longest:normalize=0[out]`;
  args.push('-filter_complex', [...chains, mix].join(';'), '-map', '[out]');
  if (opts.durationSec) args.push('-t', String(opts.durationSec));
  if (/\.wav$/i.test(output)) args.push('-c:a', 'pcm_s16le');
  else if (/\.mp3$/i.test(output)) args.push('-c:a', 'libmp3lame', '-b:a', '192k');
  else args.push('-c:a', 'aac', '-b:a', '192k');
  args.push(output);
  await runChecked(ffmpegBin(), args, { signal: opts.signal, timeoutMs: 15 * 60_000 });
  return output;
}

export interface GrayFrame {
  width: number;
  height: number;
  /** 8-bit luma, row-major. */
  data: Uint8Array;
}

/** Decode one frame at `atSec` as 8-bit grayscale (scaled to `width`, default 180 px). */
export async function grabGrayFrame(input: string, atSec: number, opts: FfmpegOptions & { width?: number } = {}): Promise<GrayFrame> {
  const info = await probe(input, opts);
  if (!info.width || !info.height) throw new Error('grabGrayFrame: no video stream');
  const width = opts.width ?? 180;
  const height = Math.max(2, Math.round((info.height * width) / info.width / 2) * 2);
  const res = await runChecked(
    ffmpegBin(),
    ['-hide_banner', '-nostats', '-v', 'error', '-ss', String(atSec), '-i', input, '-frames:v', '1', '-vf', `scale=${width}:${height}`, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'],
    { signal: opts.signal, timeoutMs: 60_000, binaryStdout: true },
  );
  const data = new Uint8Array(res.stdoutBuffer);
  if (data.length < width * height) throw new Error('grabGrayFrame: short frame');
  return { width, height, data: data.subarray(0, width * height) };
}

export interface FrameStats {
  mean: number;
  stddev: number;
}

/** Luma mean/stddev of a frame region (fractions of the frame; default whole frame). */
export function frameStats(frame: GrayFrame, region: { x: number; y: number; w: number; h: number } = { x: 0, y: 0, w: 1, h: 1 }): FrameStats {
  const x0 = Math.floor(region.x * frame.width);
  const y0 = Math.floor(region.y * frame.height);
  const x1 = Math.min(frame.width, Math.ceil((region.x + region.w) * frame.width));
  const y1 = Math.min(frame.height, Math.ceil((region.y + region.h) * frame.height));
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const v = frame.data[y * frame.width + x]!;
      sum += v;
      sq += v * v;
      n++;
    }
  }
  if (!n) return { mean: 0, stddev: 0 };
  const mean = sum / n;
  return { mean, stddev: Math.sqrt(Math.max(0, sq / n - mean * mean)) };
}

/** Mean absolute luma difference of two equally sized frames within a region (0..255). */
export function frameDiff(a: GrayFrame, b: GrayFrame, region: { x: number; y: number; w: number; h: number } = { x: 0, y: 0, w: 1, h: 1 }): number {
  if (a.width !== b.width || a.height !== b.height) throw new Error('frameDiff: size mismatch');
  const x0 = Math.floor(region.x * a.width);
  const y0 = Math.floor(region.y * a.height);
  const x1 = Math.min(a.width, Math.ceil((region.x + region.w) * a.width));
  const y1 = Math.min(a.height, Math.ceil((region.y + region.h) * a.height));
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      sum += Math.abs(a.data[y * a.width + x]! - b.data[y * a.width + x]!);
      n++;
    }
  }
  return n ? sum / n : 0;
}

export interface SynthVideoOptions {
  durationSec: number;
  width?: number;
  height?: number;
  fps?: number;
  /** Ranges (seconds) where the sine tone is silent. */
  silentRanges?: readonly SilenceRange[];
  /** Tone frequency (Hz, default 440). Pass 0 for no audio stream. */
  toneHz?: number;
  signal?: AbortSignal;
}

/**
 * Generate a synthetic test clip: ffmpeg `testsrc2` pattern (moving, with a running timecode)
 * plus a sine tone muted inside `silentRanges`. Used by tests, the render benchmark and tools/.
 */
export async function synthTestVideo(output: string, opts: SynthVideoOptions): Promise<string> {
  const w = opts.width ?? 640;
  const h = opts.height ?? 360;
  const fps = opts.fps ?? 30;
  const d = opts.durationSec;
  const args = ['-hide_banner', '-nostats', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${w}x${h}:rate=${fps}:duration=${d}`];
  const tone = opts.toneHz ?? 440;
  if (tone > 0) {
    args.push('-f', 'lavfi', '-i', `sine=frequency=${tone}:sample_rate=48000:duration=${d}`);
    const silent = opts.silentRanges ?? [];
    if (silent.length) {
      const expr = silent.map((r) => `between(t,${r.start},${r.end})`).join('+');
      args.push('-af', `volume=enable='${expr}':volume=0`);
    }
  }
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', String(fps));
  if (tone > 0) args.push('-c:a', 'aac', '-b:a', '128k', '-shortest');
  args.push('-movflags', '+faststart', output);
  await runChecked(ffmpegBin(), args, { signal: opts.signal, timeoutMs: 5 * 60_000 });
  return output;
}
