import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyCuts,
  computeKeepRanges,
  concat,
  cutsToKeepRanges,
  cutVideo,
  detectSilences,
  extractAudio,
  frameStats,
  grabGrayFrame,
  makeThumbnail,
  measureDuration,
  mixAudio,
  parseSilenceDetect,
  probe,
  probeMeasured,
  ProcessError,
  silencesToCuts,
  synthTestVideo,
} from '../src/index';

describe('silence range math', () => {
  it('parses silencedetect output, closing an open silence at the end', () => {
    const stderr = `[silencedetect @ 0x1] silence_start: 2.9978
[silencedetect @ 0x1] silence_end: 5.0021 | silence_duration: 2.0043
size=N/A time=00:00:09.00
[silencedetect @ 0x1] silence_start: 8.5`;
    expect(parseSilenceDetect(stderr, 10)).toEqual([
      { start: 2.998, end: 5.002 },
      { start: 8.5, end: 10 },
    ]);
    expect(parseSilenceDetect('[silencedetect] silence_start: -0.01\n[silencedetect] silence_end: 1.2', 5)).toEqual([{ start: 0, end: 1.2 }]);
  });

  it('pads silences, keeps media edges whole and drops short gaps', () => {
    const silences = [
      { start: 0, end: 0.8 },
      { start: 3, end: 5 },
      { start: 6, end: 6.4 },
      { start: 9.2, end: 10 },
    ];
    expect(silencesToCuts(silences, 10, { padding: 0.15, minCutSec: 0.25 })).toEqual([
      { start: 0, end: 0.65 },
      { start: 3.15, end: 4.85 },
      { start: 9.35, end: 10 },
    ]);
    expect(computeKeepRanges(silences, 10, { padding: 0.15, minCutSec: 0.25 })).toEqual([
      { start: 0.65, end: 3.15 },
      { start: 4.85, end: 9.35 },
    ]);
    expect(cutsToKeepRanges([], 4)).toEqual([{ start: 0, end: 4 }]);
    expect(cutsToKeepRanges([{ start: 0, end: 4 }], 4)).toEqual([]);
  });
});

describe('ffmpeg utilities', () => {
  let dir: string;
  let video: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'tadv-ffmpeg-'));
    video = join(dir, 'gaps.mp4');
    await synthTestVideo(video, {
      durationSec: 10,
      width: 640,
      height: 360,
      silentRanges: [
        { start: 3, end: 5 },
        { start: 7, end: 8 },
      ],
    });
  }, 60_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('probes a media file', async () => {
    const p = await probe(video);
    expect(p.durationSec).toBeCloseTo(10, 1);
    expect(p).toMatchObject({ hasVideo: true, hasAudio: true, width: 640, height: 360, fps: 30, rotation: 0, videoCodec: 'h264', audioCodec: 'aac' });
    expect(p.sizeBytes).toBeGreaterThan(1000);
    await expect(probe(join(dir, 'missing.mp4'))).rejects.toBeInstanceOf(ProcessError);
  });

  it('measures the real length when the container header lies about it', async () => {
    // Same media, mvhd/mdhd durations rewritten to 1 s (what a crafted upload would declare).
    const forged = join(dir, 'forged.mp4');
    const data = Buffer.from(readFileSync(video));
    for (const tag of ['mvhd', 'mdhd']) {
      for (let i = data.indexOf(tag); i >= 0; i = data.indexOf(tag, i + 4)) {
        const base = i + 8;
        if (data[i + 4] === 0) data.writeUInt32BE(data.readUInt32BE(base + 8), base + 12);
        else data.writeBigUInt64BE(BigInt(data.readUInt32BE(base + 16)), base + 20);
      }
    }
    writeFileSync(forged, data);
    expect((await probe(forged)).durationSec).toBeLessThan(1.5);
    expect(await measureDuration(forged)).toBeCloseTo(10, 0);
    const measured = await probeMeasured(forged);
    expect(measured.durationSec).toBeCloseTo(10, 0);
    expect(measured.hasVideo).toBe(true);
    expect((await probeMeasured(video)).durationSec).toBeCloseTo(10, 1);
  });

  it('detects the silent gaps', async () => {
    const s = await detectSilences(video, { thresholdDb: -40, minSilenceSec: 0.5 });
    expect(s).toHaveLength(2);
    expect(s[0]!.start).toBeCloseTo(3, 0);
    expect(s[0]!.end).toBeCloseTo(5, 0);
    expect(s[1]!.start).toBeCloseTo(7, 0);
    expect(s[1]!.end).toBeCloseTo(8, 0);
  });

  it('extracts 16 kHz mono wav for STT', async () => {
    const out = await extractAudio(video, join(dir, 'a.wav'));
    const p = await probe(out);
    expect(p.hasVideo).toBe(false);
    expect(p.audioCodec).toBe('pcm_s16le');
    expect(p.durationSec).toBeCloseTo(10, 1);
    const mp3 = await extractAudio(video, join(dir, 'a.mp3'), { format: 'mp3', sampleRate: 44100, mono: false });
    expect((await probe(mp3)).audioCodec).toBe('mp3');
  });

  it('makes a thumbnail', async () => {
    const out = await makeThumbnail(video, join(dir, 'thumb.jpg'), { width: 320 });
    const p = await probe(out);
    expect([p.width, p.height]).toEqual([320, 180]);
  });

  it('cuts silences out of a video', async () => {
    const silences = await detectSilences(video, { thresholdDb: -40, minSilenceSec: 0.5 });
    const keep = computeKeepRanges(silences, 10, { padding: 0, minCutSec: 0.2 });
    const out = await cutVideo(video, keep, join(dir, 'cut.mp4'));
    const p = await probe(out);
    expect(p.durationSec).toBeGreaterThan(6.7);
    expect(p.durationSec).toBeLessThan(7.3);
    expect(p.hasAudio).toBe(true);
    expect(await detectSilences(out, { thresholdDb: -40, minSilenceSec: 0.4 })).toEqual([]);
    const out2 = await applyCuts(video, join(dir, 'cut2.mp4'), [{ start: 0, end: 4 }]);
    expect((await probe(out2)).durationSec).toBeCloseTo(6, 0);
  });

  it('concatenates and mixes', async () => {
    const a = await cutVideo(video, [{ start: 0, end: 2 }], join(dir, 'c1.mp4'));
    const b = await cutVideo(video, [{ start: 5, end: 7 }], join(dir, 'c2.mp4'));
    expect((await probe(await concat([a, b], join(dir, 'cc.mp4')))).durationSec).toBeCloseTo(4, 0);
    expect((await probe(await concat([a, b], join(dir, 'cr.mp4'), { reencode: true }))).durationSec).toBeCloseTo(4, 0);
    const wav = await extractAudio(a, join(dir, 'vo.wav'));
    const mixed = await mixAudio([{ file: wav }, { file: join(dir, 'a.wav'), volume: 0.2, delaySec: 1 }], join(dir, 'mix.m4a'));
    const m = await probe(mixed);
    expect(m.hasAudio).toBe(true);
    expect(m.durationSec).toBeGreaterThan(10.5);
  });

  it('reads gray frames for blank/watermark checks', async () => {
    const f = await grabGrayFrame(video, 1, { width: 160 });
    expect([f.width, f.height]).toEqual([160, 90]);
    const s = frameStats(f);
    expect(s.stddev).toBeGreaterThan(20); // testsrc2 is far from a flat frame
    const black = join(dir, 'black.mp4');
    await synthTestVideo(black, { durationSec: 1, toneHz: 0 });
    expect((await probe(black)).hasAudio).toBe(false);
    expect(await detectSilences(black)).toEqual([{ start: 0, end: 1 }]);
  });
});
