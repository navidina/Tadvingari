import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/*
 * Minimal ffmpeg/ffprobe helpers used by the mock providers and adapters that need media
 * metadata. Binaries come from PATH (override with FFMPEG_PATH / FFPROBE_PATH).
 */

export interface RunResult {
  stdout: Buffer;
  stderr: string;
}

export function ffmpegBin(): string {
  return process.env.FFMPEG_PATH || 'ffmpeg';
}

export function ffprobeBin(): string {
  return process.env.FFPROBE_PATH || 'ffprobe';
}

export function runProcess(cmd: string, args: string[], opts: { signal?: AbortSignal; input?: Uint8Array; timeoutMs?: number } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], signal: opts.signal });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let errLen = 0;
    const timer = opts.timeoutMs ? setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs) : undefined;
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => {
      // keep at most ~4 MB of stderr (silencedetect output on long files is verbose)
      if (errLen < 4 * 1024 * 1024) {
        err.push(d);
        errLen += d.length;
      }
    });
    child.on('error', (e) => {
      if (timer) clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code, signal) => {
      if (timer) clearTimeout(timer);
      const stderr = Buffer.concat(err).toString('utf8');
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr });
      else reject(new Error(`${cmd} exited with ${code ?? signal}: ${stderr.split('\n').slice(-5).join(' ').trim()}`));
    });
    child.stdin.on('error', () => {
      // ignore EPIPE when the process exits before reading all input
    });
    if (opts.input) child.stdin.end(Buffer.from(opts.input.buffer, opts.input.byteOffset, opts.input.byteLength));
    else child.stdin.end();
  });
}

/** Container duration in seconds (ffprobe). */
export async function probeDurationSec(filePath: string, signal?: AbortSignal): Promise<number> {
  const { stdout } = await runProcess(
    ffprobeBin(),
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { signal, timeoutMs: 30_000 },
  );
  const d = Number.parseFloat(stdout.toString().trim());
  if (!Number.isFinite(d) || d <= 0) throw new Error(`could not read duration of ${filePath}`);
  return d;
}

export interface Region {
  start: number;
  end: number;
}

export interface VoiceActivity {
  durationSec: number;
  /** Mean loudness of the file (dBFS). */
  meanVolumeDb: number;
  /** Silence threshold that was used (dBFS). */
  thresholdDb: number;
  voiced: Region[];
}

/** Parse `silencedetect` stderr into silence regions. */
export function parseSilenceDetect(stderr: string, durationSec: number): Region[] {
  const silences: Region[] = [];
  let open: number | null = null;
  for (const line of stderr.split('\n')) {
    const s = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (s) {
      open = Math.max(0, Number.parseFloat(s[1]!));
      continue;
    }
    const e = /silence_end:\s*([\d.]+)/.exec(line);
    if (e) {
      silences.push({ start: open ?? 0, end: Number.parseFloat(e[1]!) });
      open = null;
    }
  }
  if (open !== null) silences.push({ start: open, end: durationSec });
  return silences;
}

/** Complement of silence regions within [0, duration], dropping blips shorter than `minVoicedSec`. */
export function invertRegions(silences: Region[], durationSec: number, minVoicedSec = 0.15): Region[] {
  const voiced: Region[] = [];
  let cursor = 0;
  for (const s of [...silences].sort((a, b) => a.start - b.start)) {
    if (s.start - cursor >= minVoicedSec) voiced.push({ start: cursor, end: Math.min(s.start, durationSec) });
    cursor = Math.max(cursor, s.end);
  }
  if (durationSec - cursor >= minVoicedSec) voiced.push({ start: cursor, end: durationSec });
  return voiced;
}

/**
 * Voice activity from audio energy: measure mean loudness (volumedetect), derive an adaptive
 * silence threshold, run silencedetect and invert. Works for any media ffmpeg can decode.
 */
export async function detectVoiceActivity(
  filePath: string,
  opts: { signal?: AbortSignal; minSilenceSec?: number; thresholdDb?: number } = {},
): Promise<VoiceActivity> {
  const durationSec = await probeDurationSec(filePath, opts.signal);
  const vol = await runProcess(ffmpegBin(), ['-hide_banner', '-nostats', '-i', filePath, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], {
    signal: opts.signal,
    timeoutMs: 120_000,
  });
  const mean = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(vol.stderr);
  const meanVolumeDb = mean && mean[1] !== '-inf' ? Number.parseFloat(mean[1]!) : -91;
  if (meanVolumeDb <= -90) return { durationSec, meanVolumeDb, thresholdDb: -90, voiced: [] };
  const thresholdDb = opts.thresholdDb ?? Math.min(-25, Math.max(-60, Math.round(meanVolumeDb - 10)));
  const minSilence = opts.minSilenceSec ?? 0.3;
  const sd = await runProcess(
    ffmpegBin(),
    ['-hide_banner', '-nostats', '-i', filePath, '-vn', '-af', `silencedetect=noise=${thresholdDb}dB:d=${minSilence}`, '-f', 'null', '-'],
    { signal: opts.signal, timeoutMs: 120_000 },
  );
  const voiced = invertRegions(parseSilenceDetect(sd.stderr, durationSec), durationSec);
  return { durationSec, meanVolumeDb, thresholdDb, voiced };
}

/** Duration of in-memory media (written to a temp file for ffprobe). */
export async function probeBytesDurationSec(bytes: Uint8Array, ext = 'bin', signal?: AbortSignal): Promise<number> {
  const dir = await mkdtemp(path.join(tmpdir(), 'tadv-probe-'));
  try {
    const file = path.join(dir, `media.${ext}`);
    await writeFile(file, bytes);
    return await probeDurationSec(file, signal);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Re-encode audio to compact mono MP3 (for APIs with upload size limits). */
export async function transcodeToMp3(inputPath: string, outputPath: string, signal?: AbortSignal): Promise<string> {
  await runProcess(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-y', '-i', inputPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', outputPath], {
    signal,
    timeoutMs: 15 * 60_000,
  });
  return outputPath;
}
