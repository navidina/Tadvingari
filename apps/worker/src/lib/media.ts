import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ffmpegBin, probe, runChecked } from '@tadvingari/renderer';
import { AppError } from '@tadvingari/shared';

/*
 * Small ffmpeg helpers for the AI processors (audio fitting for dubbing, transcoding generated
 * audio, writing provider bytes to disk).
 */

/** Maximum speed-up applied to fit a dubbed line into its time slot (beyond this it sounds rushed). */
export const MAX_TEMPO = 1.35;
/** Maximum slow-down applied to a short line (we prefer pauses over drawl). */
export const MIN_TEMPO = 0.9;

/** `atempo` filter chain for any factor (each atempo stage must be within 0.5..2). */
export function atempoChain(factor: number): string {
  if (!Number.isFinite(factor) || factor <= 0) throw new Error(`invalid tempo ${factor}`);
  const stages: number[] = [];
  let f = factor;
  while (f > 2) {
    stages.push(2);
    f /= 2;
  }
  while (f < 0.5) {
    stages.push(0.5);
    f /= 0.5;
  }
  stages.push(f);
  return stages.map((s) => `atempo=${s.toFixed(5)}`).join(',');
}

export function extensionForMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('wav')) return 'wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('webm')) return 'webm';
  if (m.includes('aac') || m.includes('mp4') || m.includes('m4a')) return m.startsWith('video') ? 'mp4' : 'm4a';
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  return 'bin';
}

/** Write provider bytes to `dir/<name>.<ext>` and return the path. */
export async function writeBytes(dir: string, name: string, data: Uint8Array, mime: string): Promise<string> {
  const file = path.join(dir, `${name}.${extensionForMime(mime)}`);
  await writeFile(file, data);
  return file;
}

/** Duration of a media file in seconds (throws MEDIA_UNREADABLE for undecodable files). */
export async function mediaDuration(file: string, signal?: AbortSignal): Promise<number> {
  try {
    const info = await probe(file, { signal });
    return info.durationSec;
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new AppError('MEDIA_UNREADABLE', { cause: err });
  }
}

/** Transcode any audio to AAC in .m4a (compact storage for generated voice-overs). */
export async function toM4a(input: string, output: string, signal?: AbortSignal): Promise<string> {
  await runChecked(ffmpegBin(), ['-hide_banner', '-nostats', '-y', '-i', input, '-vn', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output], {
    signal,
    timeoutMs: 10 * 60_000,
  });
  return output;
}

export interface FitResult {
  file: string;
  durationSec: number;
  /** Applied tempo (1 = unchanged). */
  tempo: number;
}

/**
 * Time-stretch speech so it fits `slotSec` (dubbing): speeds up to MAX_TEMPO when too long, slows
 * down to MIN_TEMPO when much shorter, then hard-limits to the slot (fade-out over the last 80 ms)
 * so lines never overlap the next one. Output is 48 kHz mono wav.
 */
export async function fitAudioToSlot(input: string, output: string, slotSec: number, signal?: AbortSignal): Promise<FitResult> {
  const dur = await mediaDuration(input, signal);
  const slot = Math.max(0.2, slotSec);
  let tempo = 1;
  if (dur > slot) tempo = Math.min(MAX_TEMPO, dur / slot);
  else if (dur < slot * 0.75) tempo = Math.max(MIN_TEMPO, dur / (slot * 0.9));
  const stretched = dur / tempo;
  const limit = Math.min(stretched, slot);
  const filters = [`aresample=48000`];
  if (Math.abs(tempo - 1) > 0.01) filters.push(atempoChain(tempo));
  if (stretched > slot + 0.01) filters.push(`afade=t=out:st=${Math.max(0, limit - 0.08).toFixed(3)}:d=0.08`);
  await runChecked(
    ffmpegBin(),
    ['-hide_banner', '-nostats', '-y', '-i', input, '-vn', '-af', filters.join(','), '-ac', '1', '-t', limit.toFixed(3), '-c:a', 'pcm_s16le', output],
    { signal, timeoutMs: 5 * 60_000 },
  );
  return { file: output, durationSec: Math.round(limit * 1000) / 1000, tempo: Math.round(tempo * 1000) / 1000 };
}

/** A silent wav of `seconds` (base track so mixes always span the whole media). */
export async function silentWav(output: string, seconds: number, signal?: AbortSignal): Promise<string> {
  await runChecked(
    ffmpegBin(),
    ['-hide_banner', '-nostats', '-y', '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=mono`, '-t', Math.max(0.1, seconds).toFixed(3), '-c:a', 'pcm_s16le', output],
    { signal, timeoutMs: 60_000 },
  );
  return output;
}

/** Grab one full-resolution frame of a video as PNG. */
export async function grabFramePng(input: string, output: string, atSec: number, signal?: AbortSignal): Promise<string> {
  await runChecked(ffmpegBin(), ['-hide_banner', '-nostats', '-y', '-ss', Math.max(0, atSec).toFixed(3), '-i', input, '-frames:v', '1', '-f', 'image2', '-c:v', 'png', output], {
    signal,
    timeoutMs: 60_000,
  });
  return output;
}
