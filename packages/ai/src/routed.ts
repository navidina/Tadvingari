import type {
  BgRemovalInput,
  BgRemovalProvider,
  BgRemovalResult,
  Capability,
  ImageGenInput,
  ImageGenProvider,
  ImageGenResult,
  LlmInput,
  LlmProvider,
  LlmResult,
  ModelRouter,
  RouteRequest,
  SttInput,
  SttProvider,
  SttResult,
  TranslationInput,
  TranslationProvider,
  TranslationResult,
  TtsInput,
  TtsProvider,
  TtsResult,
  TtsVoice,
  VideoGenInput,
  VideoGenProvider,
  VideoGenResult,
} from './types';
import type { Language } from '@tadvingari/shared';
import { estimateTokens } from './util';

/*
 * Capability facades: each implements the provider interface by routing every call through the
 * ModelRouter (cheapest adequate candidate first, automatic fallback, cost recording). These are
 * what `createProviders()` exposes as `ai.stt`, `ai.llm`, … so callers never pick providers.
 */

type Defaults = Partial<Record<Capability, RouteRequest>>;

function merge(base: RouteRequest | undefined, extra: RouteRequest): RouteRequest {
  return { ...base, ...extra, workload: { ...base?.workload, ...extra.workload } };
}

export class RoutedStt implements SttProvider {
  readonly name = 'router';
  constructor(private readonly router: ModelRouter, private readonly defaults: Defaults = {}) {}
  transcribe(input: SttInput, signal?: AbortSignal): Promise<SttResult> {
    const req = merge(this.defaults.stt, { language: input.language, workload: { seconds: input.durationSec ?? 60 } });
    return this.router.withFallback('stt', (p) => p.transcribe(input, signal), req);
  }
}

export class RoutedTts implements TtsProvider {
  readonly name = 'router';
  constructor(private readonly router: ModelRouter, private readonly defaults: Defaults = {}) {}
  listVoices(language?: Language): TtsVoice[] {
    const first = this.router.plan('tts', merge(this.defaults.tts, language ? { language } : {}))[0];
    return first ? first.provider.listVoices(language) : [];
  }
  synthesize(input: TtsInput, signal?: AbortSignal): Promise<TtsResult> {
    const characters = [...input.text].length;
    const req = merge(this.defaults.tts, { language: input.language, workload: { characters, seconds: characters / 14 } });
    return this.router.withFallback('tts', (p) => p.synthesize(input, signal), req);
  }
}

export class RoutedLlm implements LlmProvider {
  readonly name = 'router';
  constructor(private readonly router: ModelRouter, private readonly defaults: Defaults = {}) {}
  complete(input: LlmInput, signal?: AbortSignal): Promise<LlmResult> {
    const inputTokens = estimateTokens((input.system ?? '') + input.messages.map((m) => m.content).join('\n'));
    const req = merge(this.defaults.llm, { workload: { inputTokens, outputTokens: Math.round((input.maxTokens ?? 4096) / 2) } });
    return this.router.withFallback('llm', (p) => p.complete(input, signal), req);
  }
}

export class RoutedTranslation implements TranslationProvider {
  readonly name = 'router';
  constructor(private readonly router: ModelRouter, private readonly defaults: Defaults = {}) {}
  translate(input: TranslationInput, signal?: AbortSignal): Promise<TranslationResult> {
    const characters = input.texts.reduce((n, t) => n + t.length, 0);
    const tokens = estimateTokens(input.texts.join('\n'));
    const req = merge(this.defaults.translation, { language: input.target, workload: { characters, inputTokens: tokens + 400, outputTokens: tokens } });
    return this.router.withFallback('translation', (p) => p.translate(input, signal), req);
  }
}

export class RoutedImageGen implements ImageGenProvider {
  readonly name = 'router';
  constructor(private readonly router: ModelRouter, private readonly defaults: Defaults = {}) {}
  generate(input: ImageGenInput, signal?: AbortSignal): Promise<ImageGenResult> {
    return this.router.withFallback('imageGen', (p) => p.generate(input, signal), merge(this.defaults.imageGen, { workload: { count: input.count } }));
  }
}

export class RoutedVideoGen implements VideoGenProvider {
  readonly name = 'router';
  constructor(private readonly router: ModelRouter, private readonly defaults: Defaults = {}) {}
  estimateCostUsd(input: Pick<VideoGenInput, 'durationSec' | 'width' | 'height'>): number {
    const first = this.router.plan('videoGen', merge(this.defaults.videoGen, { workload: { seconds: input.durationSec, count: 1 } }))[0];
    return first ? first.provider.estimateCostUsd(input) : 0;
  }
  generate(input: VideoGenInput, signal?: AbortSignal): Promise<VideoGenResult> {
    return this.router.withFallback('videoGen', (p) => p.generate(input, signal), merge(this.defaults.videoGen, { workload: { seconds: input.durationSec, count: 1 } }));
  }
}

export class RoutedBgRemoval implements BgRemovalProvider {
  readonly name = 'router';
  constructor(private readonly router: ModelRouter, private readonly defaults: Defaults = {}) {}
  removeBackground(input: BgRemovalInput, signal?: AbortSignal): Promise<BgRemovalResult> {
    return this.router.withFallback('bgRemoval', (p) => p.removeBackground(input, signal), merge(this.defaults.bgRemoval, { workload: { count: 1 } }));
  }
}
