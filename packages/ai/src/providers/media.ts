import { computeCost, DEFAULT_COST_TABLE, lookupCost } from '../costs';
import { ProviderError } from '../errors';
import { bearer, invalidResponse, joinUrl, requestBinary, requestJson, sleep } from '../http';
import { pngSize, sniffImageMime } from '../media/encode';
import type {
  BgRemovalInput,
  BgRemovalProvider,
  BgRemovalResult,
  GeneratedImage,
  ImageGenInput,
  ImageGenProvider,
  ImageGenResult,
  VideoGenInput,
  VideoGenProvider,
  VideoGenResult,
} from '../types';
import { toBuffer } from '../util';
import type { HttpProviderOptions } from './stt';

// ------------------------------------------------------------------- image generation

export interface OpenAiImageOptions extends HttpProviderOptions {
  model?: string;
  /** Sizes the model accepts ("WxH"); the closest aspect ratio is requested. */
  sizes?: string[];
  /** Images per request (dall-e-3 accepts 1). */
  maxPerRequest?: number;
}

const MODEL_SIZES: Record<string, string[]> = {
  'dall-e-3': ['1024x1024', '1024x1792', '1792x1024'],
  'dall-e-2': ['256x256', '512x512', '1024x1024'],
  'gpt-image-1': ['1024x1024', '1024x1536', '1536x1024'],
};

/** Supported size closest to the requested aspect ratio (ties → larger area). */
export function closestSize(width: number, height: number, sizes: readonly string[]): { size: string; width: number; height: number } {
  const want = width / height;
  let best = { size: sizes[0]!, width: 1024, height: 1024, score: Number.POSITIVE_INFINITY };
  for (const s of sizes) {
    const [w, h] = s.split('x').map(Number) as [number, number];
    const score = Math.abs(Math.log(w / h / want));
    if (score < best.score - 1e-9 || (Math.abs(score - best.score) < 1e-9 && w * h > best.width * best.height)) best = { size: s, width: w, height: h, score };
  }
  return { size: best.size, width: best.width, height: best.height };
}

/** OpenAI-compatible `POST /images/generations` (base64 output; URL outputs are downloaded). */
export class OpenAiCompatibleImageProvider implements ImageGenProvider {
  readonly name = 'openai-compatible';

  constructor(private readonly opts: OpenAiImageOptions) {}

  async generate(input: ImageGenInput, signal?: AbortSignal): Promise<ImageGenResult> {
    const model = this.opts.model ?? 'dall-e-3';
    const sizes = this.opts.sizes ?? MODEL_SIZES[model] ?? ['1024x1024', '1024x1792', '1792x1024'];
    const target = closestSize(input.width, input.height, sizes);
    const perRequest = this.opts.maxPerRequest ?? (model === 'dall-e-3' ? 1 : 4);
    const prompt = input.style ? `${input.prompt}\nStyle: ${input.style}` : input.prompt;
    const images: GeneratedImage[] = [];
    while (images.length < input.count) {
      const n = Math.min(perRequest, input.count - images.length);
      const body: Record<string, unknown> = { model, prompt, n, size: target.size };
      if (!model.startsWith('gpt-image')) body.response_format = 'b64_json';
      const res = await requestJson<{ data?: { b64_json?: string; url?: string }[] }>(
        { url: joinUrl(this.opts.baseUrl, '/images/generations'), method: 'POST', headers: bearer(this.opts.apiKey), json: body },
        { provider: this.name, fetch: this.opts.fetch, timeoutMs: this.opts.timeoutMs ?? 180_000, signal },
      );
      if (!res.data?.length) throw invalidResponse(this.name, 'no images returned', res);
      for (const item of res.data) {
        let data: Uint8Array;
        if (item.b64_json) data = new Uint8Array(Buffer.from(item.b64_json, 'base64'));
        else if (item.url) data = (await requestBinary({ url: item.url }, { provider: this.name, fetch: this.opts.fetch, timeoutMs: 60_000, signal })).data;
        else throw invalidResponse(this.name, 'image without b64_json/url', item);
        const mime = sniffImageMime(data) ?? 'image/png';
        const dims = mime === 'image/png' ? pngSize(data) : null;
        images.push({ data, mime, width: dims?.width ?? target.width, height: dims?.height ?? target.height });
      }
    }
    const cost = this.opts.cost ?? lookupCost(DEFAULT_COST_TABLE, 'imageGen', this.name, model).cost;
    return { images: images.slice(0, input.count), provider: this.name, model, costUsd: computeCost(cost, { count: Math.min(images.length, input.count) }) };
  }
}

// ------------------------------------------------------------------- video generation

export interface AsyncVideoOptions extends HttpProviderOptions {
  /** Submit path; status is `${path}/{id}`. Default '/generations'. */
  path?: string;
  pollIntervalMs?: number;
  /** Max wait for a job. Default 15 min. */
  maxWaitMs?: number;
}

interface VideoJob {
  id?: string;
  status?: string;
  progress?: number;
  video_url?: string;
  url?: string;
  output?: { url?: string } | string[] | string;
  video_base64?: string;
  duration?: number;
  error?: string | { message?: string };
  model?: string;
}

const DONE = new Set(['succeeded', 'success', 'completed', 'complete', 'done', 'finished']);
const FAILED = new Set(['failed', 'error', 'canceled', 'cancelled', 'rejected', 'expired']);

function videoUrl(job: VideoJob): string | undefined {
  if (job.video_url) return job.video_url;
  if (job.url) return job.url;
  if (typeof job.output === 'string') return job.output;
  if (Array.isArray(job.output)) return job.output[0];
  return job.output?.url;
}

/**
 * Generic asynchronous video-generation API: `POST <base><path>` `{prompt, duration, width, height,
 * image?: {data(base64), mime}}` → `{id}`; poll `GET <base><path>/{id}` until `status` is
 * succeeded (then `video_url|url|output` is downloaded, or `video_base64` decoded) or failed.
 */
export class AsyncHttpVideoProvider implements VideoGenProvider {
  readonly name = 'http-async';

  constructor(private readonly opts: AsyncVideoOptions) {}

  estimateCostUsd(input: Pick<VideoGenInput, 'durationSec' | 'width' | 'height'>): number {
    const cost = this.opts.cost ?? lookupCost(DEFAULT_COST_TABLE, 'videoGen', this.name, this.opts.model ?? '*').cost;
    return computeCost(cost, { seconds: input.durationSec, count: 1 });
  }

  async generate(input: VideoGenInput, signal?: AbortSignal): Promise<VideoGenResult> {
    const base = joinUrl(this.opts.baseUrl, this.opts.path ?? '/generations');
    const http = { provider: this.name, fetch: this.opts.fetch, timeoutMs: this.opts.timeoutMs ?? 60_000, signal };
    const submitted = await requestJson<VideoJob>(
      {
        url: base,
        method: 'POST',
        headers: bearer(this.opts.apiKey),
        json: {
          prompt: input.prompt,
          duration: input.durationSec,
          width: input.width,
          height: input.height,
          ...(this.opts.model ? { model: this.opts.model } : {}),
          ...(input.image ? { image: { data: toBuffer(input.image.data).toString('base64'), mime: input.image.mime } } : {}),
        },
      },
      http,
    );
    if (!submitted.id) throw invalidResponse(this.name, 'submit response without id', submitted);
    const deadline = Date.now() + (this.opts.maxWaitMs ?? 15 * 60_000);
    let job: VideoJob = submitted;
    while (!DONE.has((job.status ?? '').toLowerCase())) {
      const status = (job.status ?? '').toLowerCase();
      if (FAILED.has(status)) {
        const msg = typeof job.error === 'string' ? job.error : job.error?.message;
        throw new ProviderError(`${this.name}: job ${submitted.id} ${status}${msg ? `: ${msg}` : ''}`, { provider: this.name, kind: 'unavailable' });
      }
      if (Date.now() > deadline) throw new ProviderError(`${this.name}: job ${submitted.id} timed out`, { provider: this.name, kind: 'timeout' });
      try {
        await sleep(this.opts.pollIntervalMs ?? 3000, signal);
      } catch (err) {
        throw new ProviderError('aborted', { provider: this.name, kind: 'aborted', cause: err });
      }
      job = await requestJson<VideoJob>({ url: `${base}/${encodeURIComponent(submitted.id)}`, headers: bearer(this.opts.apiKey) }, http);
    }
    let video: Uint8Array;
    if (job.video_base64) video = new Uint8Array(Buffer.from(job.video_base64, 'base64'));
    else {
      const url = videoUrl(job);
      if (!url) throw invalidResponse(this.name, 'finished job without video', job);
      video = (await requestBinary({ url }, { ...http, timeoutMs: 5 * 60_000 })).data;
    }
    if (!video.length) throw invalidResponse(this.name, 'empty video');
    const durationSec = job.duration ?? input.durationSec;
    return { video, mime: 'video/mp4', durationSec, provider: this.name, model: job.model ?? this.opts.model ?? 'http-async', costUsd: this.estimateCostUsd({ ...input, durationSec }) };
  }
}

// ------------------------------------------------------------------- background removal

export interface HttpBgRemovalOptions extends HttpProviderOptions {
  /** Endpoint path (rembg server: '/api/remove'). */
  path?: string;
  /** Multipart field name. Default 'file'. */
  field?: string;
}

/** Self-hosted background removal (rembg-compatible): multipart image in → PNG with alpha out. */
export class HttpBgRemovalProvider implements BgRemovalProvider {
  readonly name = 'http';

  constructor(private readonly opts: HttpBgRemovalOptions) {}

  async removeBackground(input: BgRemovalInput, signal?: AbortSignal): Promise<BgRemovalResult> {
    const form = new FormData();
    const ext = input.mime.split('/')[1] ?? 'png';
    form.append(this.opts.field ?? 'file', new Blob([toBuffer(input.image)], { type: input.mime }), `image.${ext}`);
    const res = await requestBinary(
      { url: joinUrl(this.opts.baseUrl, this.opts.path ?? '/api/remove'), method: 'POST', headers: bearer(this.opts.apiKey), body: form },
      { provider: this.name, fetch: this.opts.fetch, timeoutMs: this.opts.timeoutMs ?? 120_000, signal },
    );
    if (sniffImageMime(res.data) !== 'image/png') throw invalidResponse(this.name, `expected PNG, got ${res.contentType}`);
    const model = this.opts.model ?? 'rembg';
    const cost = this.opts.cost ?? lookupCost(DEFAULT_COST_TABLE, 'bgRemoval', this.name, model).cost;
    return { image: res.data, mime: 'image/png', provider: this.name, model, costUsd: computeCost(cost, { count: 1 }) };
  }
}
