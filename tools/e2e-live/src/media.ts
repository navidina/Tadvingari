import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** Voiced ranges (seconds) of the synthetic test clip; every gap is > 1 s of digital silence. */
export const VOICED_SEGMENTS: ReadonlyArray<readonly [number, number]> = [
  [0.6, 5.4],
  [7.0, 12.6],
  [14.2, 19.0],
  [20.8, 26.2],
  [27.8, 32.4],
  [34.4, 39.8],
  [41.6, 46.2],
  [47.8, 51.2],
];
export const TEST_CLIP_SECONDS = 53;

/** Total silence (s) between/around the voiced segments of a clip of `duration` seconds. */
export function silenceSeconds(segments: ReadonlyArray<readonly [number, number]>, duration: number): number {
  const voiced = segments.reduce((s, [a, b]) => s + (b - a), 0);
  return duration - voiced;
}

/**
 * ffmpeg `aevalsrc` expression for a speech-like signal: a 140 Hz voice with two harmonics,
 * amplitude-modulated at a syllable rate (4.5 Hz, never fully silent inside a segment), gated to
 * the voiced segments.
 */
export function speechLikeExpr(segments: ReadonlyArray<readonly [number, number]>): string {
  const gate = segments.map(([a, b]) => `between(t,${a},${b})`).join('+');
  const voice = '(sin(2*PI*140*t)+0.5*sin(2*PI*280*t)+0.3*sin(2*PI*420*t))';
  const syllables = '(0.55+0.45*sin(2*PI*4.5*t))';
  return `0.28*${voice}*${syllables}*(${gate})`;
}

async function ffmpeg(args: string[]): Promise<void> {
  await exec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 16 * 1024 * 1024 });
}

/** 9:16 720×1280 H.264/AAC clip: animated gradient + moving disc, speech-like audio with silences. */
export async function makeTestVideo(out: string, seconds = TEST_CLIP_SECONDS): Promise<void> {
  await ffmpeg([
    '-f', 'lavfi', '-i', `gradients=s=720x1280:c0=0x1e3a8a:c1=0x6d28d9:c2=0x0f766e:c3=0xb45309:nb_colors=4:speed=0.015:rate=30:duration=${seconds}`,
    '-f', 'lavfi', '-i', `color=c=0xfacc15@0.85:s=160x160:r=30:d=${seconds},format=rgba,geq=r='250':g='204':b='21':a='if(lt((X-80)*(X-80)+(Y-80)*(Y-80),6400),220,0)'`,
    '-f', 'lavfi', '-i', `aevalsrc='${speechLikeExpr(VOICED_SEGMENTS)}':s=44100:d=${seconds}`,
    '-filter_complex', `[0:v][1:v]overlay=x='280+200*sin(t*0.7)':y='300+120*cos(t*0.5)':shortest=1,format=yuv420p[v]`,
    '-map', '[v]', '-map', '2:a',
    '-t', String(seconds),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart',
    out,
  ]);
}

/** Short video without an audio track (forces a final silence-cut failure). */
export async function makeSilentVideo(out: string, seconds = 4): Promise<void> {
  await ffmpeg(['-f', 'lavfi', '-i', `testsrc2=size=360x640:rate=30:duration=${seconds}`, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', out]);
}

/** Product photo (PNG): a coloured "bottle" on a light background. */
export async function makeProductImage(out: string): Promise<void> {
  await ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=0xf1f5f9:s=800x800:d=1',
    '-f', 'lavfi', '-i', 'color=c=0x7c3aed:s=260x520:d=1',
    '-filter_complex', '[0:v][1:v]overlay=270:160',
    '-frames:v', '1', out,
  ]);
}

export interface ProbeInfo {
  durationSec: number;
  sizeBytes: number;
  formatName: string;
  video: { codec: string; width: number; height: number; fps: number } | null;
  audio: { codec: string; sampleRate: number; channels: number } | null;
}

export async function probeFile(file: string): Promise<ProbeInfo> {
  const { stdout } = await exec('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=format_name,duration:stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels',
    '-of', 'json', file,
  ]);
  const j = JSON.parse(stdout) as {
    format: { format_name: string; duration: string };
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string; sample_rate?: string; channels?: number }[];
  };
  const v = j.streams.find((s) => s.codec_type === 'video');
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const [num, den] = (v?.r_frame_rate ?? '0/1').split('/').map(Number);
  return {
    durationSec: Number(j.format.duration),
    sizeBytes: (await stat(file)).size,
    formatName: j.format.format_name,
    video: v ? { codec: v.codec_name, width: v.width ?? 0, height: v.height ?? 0, fps: den ? (num ?? 0) / den : 0 } : null,
    audio: a ? { codec: a.codec_name, sampleRate: Number(a.sample_rate ?? 0), channels: a.channels ?? 0 } : null,
  };
}

/** Mean volume (dBFS) of a file's audio, via ffmpeg volumedetect. */
export async function meanVolumeDb(file: string): Promise<number | null> {
  const { stderr } = await exec('ffmpeg', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { maxBuffer: 16 * 1024 * 1024 });
  const m = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(stderr);
  if (!m) return null;
  return m[1] === '-inf' ? -Infinity : Number(m[1]);
}

export async function extractFrame(file: string, atSec: number, out: string, width?: number): Promise<void> {
  await ffmpeg(['-ss', atSec.toFixed(2), '-i', file, '-frames:v', '1', ...(width ? ['-vf', `scale=${width}:-2`] : []), out]);
}

/** Horizontal contact sheet of frames at the given times (each scaled to `width`). */
export async function contactSheet(file: string, times: number[], out: string, width = 270): Promise<void> {
  const inputs = times.flatMap((t) => ['-ss', t.toFixed(2), '-i', file]);
  const scaled = times.map((_, i) => `[${i}:v]scale=${width}:-2,setsar=1[f${i}]`).join(';');
  const stack = `${times.map((_, i) => `[f${i}]`).join('')}hstack=inputs=${times.length}[out]`;
  await ffmpeg([...inputs, '-filter_complex', `${scaled};${stack}`, '-map', '[out]', '-frames:v', '1', out]);
}

/** Re-encode an mp4 (H.264/AAC) at rising CRF until it is under `maxBytes`. Returns the CRF used. */
export async function reencodeUnder(file: string, out: string, maxBytes: number): Promise<number> {
  for (const crf of [26, 29, 32, 35, 38]) {
    await ffmpeg(['-i', file, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', out]);
    if ((await stat(out)).size <= maxBytes) return crf;
  }
  throw new Error(`could not get ${file} under ${maxBytes} bytes`);
}
