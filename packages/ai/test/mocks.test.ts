import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { captionSegmentSchema, ZWNJ } from '@tadvingari/shared';
import {
  MockBgRemovalProvider,
  MockImageGenProvider,
  MockLlmProvider,
  MockSttProvider,
  MockTranslationProvider,
  MockTtsProvider,
  MockVideoGenProvider,
  correctTranscriptSpelling,
  coverDesignSchema,
  detectVoiceActivity,
  encodePng,
  generateCoverDesign,
  generateDirectorPlan,
  generateVideoScript,
  pngSize,
  probeBytesDurationSec,
  selectHighlights,
  translateSegments,
  wavDurationSec,
} from '../src/index';
import { CATALOG, transcriptSegments } from './fixtures';
import { tempDir, writeSpeechLikeWav } from './helpers';

let dir: string;
let cleanup: () => Promise<void>;
const VOICED = [
  { start: 0.5, end: 3.0 },
  { start: 4.5, end: 7.0 },
  { start: 8.0, end: 9.5 },
];

beforeAll(async () => {
  ({ dir, cleanup } = await tempDir());
});
afterAll(async () => {
  await cleanup();
});

describe('MockSttProvider', () => {
  it('places Persian words only inside voiced regions measured from the audio', async () => {
    const file = await writeSpeechLikeWav(path.join(dir, 'speech.wav'), 10, VOICED);
    const va = await detectVoiceActivity(file);
    expect(va.voiced.length).toBe(3);
    va.voiced.forEach((r, i) => {
      expect(r.start).toBeCloseTo(VOICED[i]!.start, 0);
      expect(r.end).toBeCloseTo(VOICED[i]!.end, 0);
    });

    const stt = new MockSttProvider();
    const res = await stt.transcribe({ filePath: file, language: 'fa' });
    expect(res).toMatchObject({ provider: 'mock', model: 'mock', costUsd: 0, language: 'fa' });
    expect(res.durationSec).toBeCloseTo(10, 1);
    const words = res.segments.flatMap((s) => s.words);
    expect(words.length).toBeGreaterThan(10);
    // ≈ 2-3.5 words per voiced second
    const voicedSec = VOICED.reduce((n, v) => n + v.end - v.start, 0);
    expect(words.length / voicedSec).toBeGreaterThan(1.5);
    expect(words.length / voicedSec).toBeLessThan(4);
    for (const w of words) {
      const inside = va.voiced.some((r) => w.start >= r.start - 0.05 && w.end <= r.end + 0.05);
      expect(inside, `${w.text} ${w.start}-${w.end}`).toBe(true);
      expect(w.confidence).toBeGreaterThan(0.7);
      expect(/[؀-ۿ]/.test(w.text)).toBe(true);
    }
    for (const s of res.segments) expect(captionSegmentSchema.safeParse(s).success).toBe(true);
    expect(res.text.length).toBeGreaterThan(20);

    // deterministic
    const again = await stt.transcribe({ filePath: file, language: 'fa' });
    expect(again.text).toBe(res.text);
  });

  it('returns no words for silence and falls back to durationSec for undecodable input', async () => {
    const silent = await writeSpeechLikeWav(path.join(dir, 'silent.wav'), 2, []);
    const res = await new MockSttProvider().transcribe({ filePath: silent, language: 'fa' });
    expect(res.segments).toEqual([]);

    const junk = path.join(dir, 'junk.bin');
    await writeFile(junk, 'not audio');
    const fb = await new MockSttProvider().transcribe({ filePath: junk, language: 'en', durationSec: 3 });
    expect(fb.durationSec).toBe(3);
    expect(fb.segments.length).toBeGreaterThan(0);
    await expect(new MockSttProvider().transcribe({ filePath: junk, language: 'fa' })).rejects.toMatchObject({ kind: 'bad_request' });
  });
});

describe('MockTtsProvider', () => {
  it('synthesizes a real WAV whose duration follows text length and speed', async () => {
    const tts = new MockTtsProvider();
    expect(tts.listVoices('fa').map((v) => v.id)).toEqual(['fa-mina', 'fa-arash', 'fa-sara', 'fa-dariush', 'fa-nava']);
    expect(tts.listVoices('fa').every((v) => v.language === 'fa' && v.nameFa.length > 0)).toBe(true);
    const short = await tts.synthesize({ text: 'سلام', language: 'fa' });
    const long = await tts.synthesize({ text: 'سلام به همه دوستان عزیز. امروز یک محصول فوق‌العاده را معرفی می‌کنیم که قیمت بسیار مناسبی دارد.', language: 'fa', voice: 'fa-arash' });
    const fast = await tts.synthesize({ text: 'سلام به همه دوستان عزیز. امروز یک محصول فوق‌العاده را معرفی می‌کنیم که قیمت بسیار مناسبی دارد.', language: 'fa', voice: 'fa-arash', speed: 2 });
    expect(long.mime).toBe('audio/wav');
    expect(wavDurationSec(long.audio)).toBeCloseTo(long.durationSec, 1);
    expect(long.durationSec).toBeGreaterThan(short.durationSec * 3);
    expect(fast.durationSec).toBeLessThan(long.durationSec * 0.7);
    expect(long.words!.length).toBe(17);
    expect(long.words!.at(-1)!.end).toBeLessThanOrEqual(long.durationSec);
    expect(long.model).toBe('fa-arash');
    expect(long.characters).toBeGreaterThan(50);
    // ffprobe agrees (valid file)
    expect(await probeBytesDurationSec(long.audio, 'wav')).toBeCloseTo(long.durationSec, 1);
  });
});

describe('Mock media providers', () => {
  it('generates PNG images of the requested size, deterministic per prompt', async () => {
    const res = await new MockImageGenProvider().generate({ prompt: 'گل‌های بهاری', width: 320, height: 180, count: 2 });
    expect(res.images).toHaveLength(2);
    expect(pngSize(res.images[0]!.data)).toEqual({ width: 320, height: 180 });
    expect(Buffer.from(res.images[0]!.data).equals(Buffer.from(res.images[1]!.data))).toBe(false);
    const again = await new MockImageGenProvider().generate({ prompt: 'گل‌های بهاری', width: 320, height: 180, count: 1 });
    expect(Buffer.from(again.images[0]!.data).equals(Buffer.from(res.images[0]!.data))).toBe(true);
  });

  it('generates a playable mp4 of the requested duration (with and without reference image)', async () => {
    const vg = new MockVideoGenProvider();
    expect(vg.estimateCostUsd()).toBe(0);
    const res = await vg.generate({ prompt: 'ساحل در غروب', durationSec: 2, width: 360, height: 640 });
    expect(res.mime).toBe('video/mp4');
    expect(await probeBytesDurationSec(res.video, 'mp4')).toBeCloseTo(2, 0);
    const img = (await new MockImageGenProvider().generate({ prompt: 'x', width: 200, height: 200, count: 1 })).images[0]!;
    const withImg = await vg.generate({ prompt: 'zoom', durationSec: 1, width: 320, height: 320, image: { data: img.data, mime: 'image/png' } });
    expect(await probeBytesDurationSec(withImg.video, 'mp4')).toBeCloseTo(1, 0);
  }, 60_000);

  it('removes the background into a PNG with transparent corners and opaque centre', async () => {
    const w = 64;
    const h = 64;
    const rgba = new Uint8Array(w * h * 4).fill(200);
    const input = encodePng(w, h, rgba);
    const res = await new MockBgRemovalProvider().removeBackground({ image: input, mime: 'image/png' });
    expect(res.mime).toBe('image/png');
    expect(pngSize(res.image)).toEqual({ width: w, height: h });
    // decode alpha via ffmpeg to raw rgba
    const { runProcess, ffmpegBin } = await import('../src/media/ffmpeg');
    const raw = (await runProcess(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { input: res.image })).stdout;
    const alphaAt = (x: number, y: number) => raw[(y * w + x) * 4 + 3];
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(w / 2, h / 2)).toBe(255);
    await expect(new MockBgRemovalProvider().removeBackground({ image: new Uint8Array([1, 2, 3]), mime: 'image/png' })).rejects.toMatchObject({ kind: 'bad_request' });
  });
});

describe('MockLlmProvider answers every structured prompt with schema-valid output', () => {
  const llm = new MockLlmProvider();

  it('smart director: picks catalog templates matching the brief', async () => {
    const res = await generateDirectorPlan(llm, {
      brief: 'یک ویدیوی تبریک نوروز برای فروشگاه گل من بساز. عید همه مبارک',
      aspect: '9:16',
      targetDurationSec: 15,
      catalog: CATALOG,
      assets: [{ id: 'asset-logo', kind: 'logo' }],
    });
    expect(res.provider).toBe('mock');
    expect(res.plan.scenes.some((s) => s.templateId === 'scene.nowruz-sabzeh')).toBe(true);
    expect(res.plan.captionStyleId).toBe('caption.karaoke-pop');
    expect(res.durationSec).toBeGreaterThan(5);
    expect(res.durationSec).toBeLessThanOrEqual(15 * 1.25);
    expect(res.warnings).toEqual([]);
  });

  it('text to video from a product', async () => {
    const res = await generateVideoScript(llm, {
      aspect: '9:16',
      targetDurationSec: 20,
      catalog: CATALOG,
      product: {
        url: 'https://shop.example/p/1',
        title: 'کفش ورزشی مدل آسمان',
        description: 'کفشی سبک و راحت برای پیاده‌روی روزانه. زیره ضدلغزش و دوام بالا دارد.',
        price: { amount: 1_250_000, currency: 'IRT' },
        images: ['https://shop.example/a.jpg', 'https://shop.example/b.jpg'],
        sources: ['json-ld'],
      },
    });
    expect(res.script.scenes.length).toBeGreaterThanOrEqual(3);
    expect(res.script.scenes.some((s) => s.voiceover.includes('۱٬۲۵۰٬۰۰۰ تومان'))).toBe(true);
    expect(res.script.scenes.every((s) => s.imageIndex == null || s.imageIndex < 2)).toBe(true);
    expect(res.durationSec).toBeGreaterThanOrEqual(19);
  });

  it('highlights from a transcript', async () => {
    const segments = transcriptSegments();
    const res = await selectHighlights(llm, { segments, durationSec: segments.at(-1)!.end, count: 2, targetDurationSec: 10 });
    expect(res.highlights).toHaveLength(2);
    const [a, b] = res.highlights;
    expect(a!.score).toBeGreaterThanOrEqual(b!.score);
    expect(a!.start < b!.end && b!.start < a!.end).toBe(false);
    for (const c of res.highlights) {
      expect(segments.some((s) => Math.abs(s.start - c.start) < 1e-3)).toBe(true);
      expect(segments.some((s) => Math.abs(s.end - c.end) < 1e-3)).toBe(true);
    }
  });

  it('translation preserves segment ids and timings', async () => {
    const segments = transcriptSegments().slice(0, 3);
    const res = await translateSegments(new MockTranslationProvider(), segments, 'fa', 'en');
    expect(res.provider).toBe('mock');
    expect(res.segments.map((s) => [s.id, s.start, s.end])).toEqual(segments.map((s) => [s.id, s.start, s.end]));
    expect(res.segments[0]!.words.map((w) => w.text).join(' ')).toMatch(/^hello to everyone friends dear$/);
    for (const s of res.segments) expect(captionSegmentSchema.safeParse(s).success).toBe(true);
  });

  it('spelling correction changes only word texts', async () => {
    const words = [
      { text: 'مرصی', start: 0, end: 0.4 },
      { text: 'ميخوام', start: 0.5, end: 1 },
      { text: 'برم', start: 1.1, end: 1.4 },
    ];
    const res = await correctTranscriptSpelling(llm, words);
    expect(res.words.map((w) => w.text)).toEqual(['مرسی', `می${ZWNJ}خوام`, 'برم']);
    expect(res.words.map((w) => [w.start, w.end])).toEqual(words.map((w) => [w.start, w.end]));
    expect(res.changed).toEqual([0, 1]);
  });

  it('cover design', async () => {
    const res = await generateCoverDesign(llm, { title: 'راز موفقیت', aspect: '9:16', brandColors: ['#112233', '#ffcc00'] });
    expect(coverDesignSchema.safeParse(res.data).success).toBe(true);
    expect(res.data.palette).toEqual(['#112233', '#ffcc00']);
  });

  it('free-form prompts get a Persian reply', async () => {
    const res = await llm.complete({ messages: [{ role: 'user', content: 'سلام' }] });
    expect(res.text).toContain('سلام');
    expect(res.usage.inputTokens).toBeGreaterThan(0);
  });
});

describe('fixtures sanity', () => {
  it('writes readable WAV', async () => {
    const f = await writeSpeechLikeWav(path.join(dir, 'x.wav'), 1, [{ start: 0, end: 1 }]);
    expect(wavDurationSec(new Uint8Array(await readFile(f)))).toBeCloseTo(1, 2);
  });
});
