import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ProviderError } from '../../errors';
import { encodePng, sniffImageMime } from '../../media/encode';
import { ffmpegBin, runProcess } from '../../media/ffmpeg';
import type {
  BgRemovalInput,
  BgRemovalProvider,
  BgRemovalResult,
  GeneratedImage,
  ImageGenInput,
  ImageGenProvider,
  ImageGenResult,
  TranslationInput,
  TranslationProvider,
  TranslationResult,
  VideoGenInput,
  VideoGenProvider,
  VideoGenResult,
} from '../../types';
import { clamp, createRng, seedFrom, toBuffer } from '../../util';
import { LlmTranslationProvider } from '../../prompts/translate';
import { MockLlmProvider } from './llm';

const MAX_SIDE = 2048;

function hsl(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/** Deterministic abstract artwork (gradient + soft circles) seeded by the prompt. */
export function renderMockImage(prompt: string, width: number, height: number, variant = 0): Uint8Array {
  const rng = createRng(seedFrom(`${prompt}|${variant}`));
  const hue = rng() * 360;
  const c1 = hsl(hue, 0.65, 0.35);
  const c2 = hsl((hue + 40 + rng() * 80) % 360, 0.75, 0.6);
  const circles = Array.from({ length: 5 }, () => ({
    x: rng() * width,
    y: rng() * height,
    r: (0.08 + rng() * 0.25) * Math.min(width, height),
    c: hsl((hue + rng() * 180) % 360, 0.8, 0.7),
    a: 0.25 + rng() * 0.35,
  }));
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = (x / width + y / height) / 2;
      let r = c1[0] + (c2[0] - c1[0]) * t;
      let g = c1[1] + (c2[1] - c1[1]) * t;
      let b = c1[2] + (c2[2] - c1[2]) * t;
      for (const c of circles) {
        const d = Math.hypot(x - c.x, y - c.y);
        if (d < c.r) {
          const k = c.a * (1 - d / c.r);
          r += (c.c[0] - r) * k;
          g += (c.c[1] - g) * k;
          b += (c.c[2] - b) * k;
        }
      }
      const i = (y * width + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
  return encodePng(width, height, rgba);
}

export class MockImageGenProvider implements ImageGenProvider {
  readonly name = 'mock';

  async generate(input: ImageGenInput): Promise<ImageGenResult> {
    const width = Math.round(clamp(input.width, 16, MAX_SIDE));
    const height = Math.round(clamp(input.height, 16, MAX_SIDE));
    const count = Math.round(clamp(input.count, 1, 10));
    const images: GeneratedImage[] = [];
    for (let i = 0; i < count; i++) {
      images.push({ data: renderMockImage(`${input.prompt}|${input.style ?? ''}`, width, height, i), mime: 'image/png', width, height });
    }
    return { images, provider: this.name, model: 'mock', costUsd: 0 };
  }
}

function even(n: number): number {
  const v = Math.round(clamp(n, 16, 1920));
  return v % 2 === 0 ? v : v + 1;
}

/** Short H.264 clip: animated gradient seeded by the prompt, or a slow zoom over the reference image. */
export class MockVideoGenProvider implements VideoGenProvider {
  readonly name = 'mock';

  estimateCostUsd(): number {
    return 0;
  }

  async generate(input: VideoGenInput, signal?: AbortSignal): Promise<VideoGenResult> {
    const w = even(input.width);
    const h = even(input.height);
    const d = clamp(input.durationSec, 1, 20);
    const dir = await mkdtemp(path.join(tmpdir(), 'tadv-mockvid-'));
    try {
      const out = path.join(dir, 'out.mp4');
      const rng = createRng(seedFrom(input.prompt));
      const hex = () => `0x${Math.floor(rng() * 0xffffff).toString(16).padStart(6, '0')}`;
      let args: string[];
      if (input.image) {
        const img = path.join(dir, 'ref');
        await writeFile(img, toBuffer(input.image.data));
        const frames = Math.round(d * 30);
        args = [
          '-loop', '1', '-i', img,
          '-vf', `scale=${w * 2}:${h * 2}:force_original_aspect_ratio=increase,crop=${w * 2}:${h * 2},zoompan=z='min(zoom+0.0015,1.3)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${w}x${h}:fps=30,format=yuv420p`,
          '-t', String(d),
        ];
      } else {
        args = ['-f', 'lavfi', '-i', `gradients=s=${w}x${h}:d=${d}:r=30:c0=${hex()}:c1=${hex()}:c2=${hex()}:speed=0.015,format=yuv420p`];
      }
      await runProcess(ffmpegBin(), ['-hide_banner', '-loglevel', 'error', '-y', ...args, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], {
        signal,
        timeoutMs: 120_000,
      });
      const video = new Uint8Array(await readFile(out));
      return { video, mime: 'video/mp4', durationSec: d, provider: this.name, model: 'mock', costUsd: 0 };
    } catch (err) {
      if (signal?.aborted) throw new ProviderError('aborted', { provider: this.name, kind: 'aborted', cause: err });
      throw new ProviderError(`mock video: ffmpeg failed: ${(err as Error).message}`, { provider: this.name, kind: 'unavailable', cause: err });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

/**
 * Background removal stand-in: keeps a soft-edged ellipse around the centre (where the subject
 * usually is) and makes the rest transparent. Output is a real RGBA PNG of the input size.
 */
export class MockBgRemovalProvider implements BgRemovalProvider {
  readonly name = 'mock';

  async removeBackground(input: BgRemovalInput, signal?: AbortSignal): Promise<BgRemovalResult> {
    if (!sniffImageMime(input.image)) throw new ProviderError('mock bg removal: unsupported image', { provider: this.name, kind: 'bad_request' });
    const alpha = "255*clip((1-hypot((X-W/2)/(W*0.40),(Y-H/2)/(H*0.47)))*6,0,1)";
    try {
      const { stdout } = await runProcess(
        ffmpegBin(),
        ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-frames:v', '1', '-vf', `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${alpha}'`, '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'],
        { input: input.image, signal, timeoutMs: 60_000 },
      );
      return { image: new Uint8Array(stdout), mime: 'image/png', provider: this.name, model: 'mock', costUsd: 0 };
    } catch (err) {
      if (signal?.aborted) throw new ProviderError('aborted', { provider: this.name, kind: 'aborted', cause: err });
      throw new ProviderError(`mock bg removal: ffmpeg failed: ${(err as Error).message}`, { provider: this.name, kind: 'bad_request', cause: err });
    }
  }
}

/** Lexicon/transliteration translator (deterministic) with the same batching as the LLM one. */
export class MockTranslationProvider implements TranslationProvider {
  readonly name = 'mock';
  private readonly inner = new LlmTranslationProvider(new MockLlmProvider());

  async translate(input: TranslationInput, signal?: AbortSignal): Promise<TranslationResult> {
    const res = await this.inner.translate(input, signal);
    return { ...res, provider: this.name, model: 'mock', costUsd: 0 };
  }
}
