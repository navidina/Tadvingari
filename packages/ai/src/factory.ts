import type { Env } from '@tadvingari/shared';
import { DEFAULT_COST_TABLE, lookupCost, type CostTable } from './costs';
import type { FetchLike } from './http';
import { LlmTranslationProvider } from './prompts/translate';
import { MockLlmProvider } from './providers/mock/llm';
import { MockBgRemovalProvider, MockImageGenProvider, MockTranslationProvider, MockVideoGenProvider } from './providers/mock/media';
import { MockSttProvider } from './providers/mock/stt';
import { MockTtsProvider } from './providers/mock/tts';
import { AnthropicLlmProvider, OpenAiCompatibleLlmProvider } from './providers/llm';
import { AsyncHttpVideoProvider, HttpBgRemovalProvider, OpenAiCompatibleImageProvider } from './providers/media';
import { OpenAiCompatibleSttProvider, WhisperServiceSttProvider } from './providers/stt';
import { HttpTtsProvider, OpenAiCompatibleTtsProvider } from './providers/tts';
import { RoutedBgRemoval, RoutedImageGen, RoutedLlm, RoutedStt, RoutedTranslation, RoutedTts, RoutedVideoGen } from './routed';
import { CostAwareRouter, type RouterOptions } from './router';
import type { AiProviders, Capability, CapabilityMap, RouteCandidate, RouteRequest } from './types';

export type ProviderEnv = Pick<
  Env,
  | 'STT_PROVIDER'
  | 'WHISPER_SERVICE_URL'
  | 'STT_OPENAI_BASE_URL'
  | 'STT_OPENAI_API_KEY'
  | 'STT_MODEL'
  | 'LLM_PROVIDER'
  | 'ANTHROPIC_API_KEY'
  | 'ANTHROPIC_BASE_URL'
  | 'ANTHROPIC_MODEL'
  | 'OPENAI_BASE_URL'
  | 'OPENAI_API_KEY'
  | 'OPENAI_MODEL'
  | 'TTS_PROVIDER'
  | 'TTS_BASE_URL'
  | 'TTS_API_KEY'
  | 'TRANSLATION_PROVIDER'
  | 'IMAGE_PROVIDER'
  | 'IMAGE_API_URL'
  | 'IMAGE_API_KEY'
  | 'VIDEO_PROVIDER'
  | 'VIDEO_API_URL'
  | 'VIDEO_API_KEY'
  | 'BG_REMOVAL_PROVIDER'
  | 'BG_REMOVAL_API_URL'
  | 'BG_REMOVAL_API_KEY'
>;

export interface CreateProvidersOptions {
  fetch?: FetchLike;
  /** Entries merged over DEFAULT_COST_TABLE. */
  costTable?: CostTable;
  router?: RouterOptions;
  /** Additional candidates (e.g. a second LLM gateway) registered after the env ones. */
  extraCandidates?: RouteCandidate[];
  /** Default route requirements per capability (e.g. `{ llm: { minQuality: 4 } }`). */
  defaults?: Partial<Record<Capability, RouteRequest>>;
}

export interface ProviderSpec {
  name: string;
  model?: string;
}

/**
 * Parse a provider list env value: comma-separated `name[:model]` entries in preference order,
 * e.g. `TTS_PROVIDER=http,openai-compatible:tts-1-hd` (free-form provider variables only).
 */
export function parseProviderSpecs(value: string): ProviderSpec[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const i = s.indexOf(':');
      return i < 0 ? { name: s } : { name: s.slice(0, i).trim(), model: s.slice(i + 1).trim() || undefined };
    });
}

function required(value: string | undefined, key: string, provider: string): string {
  if (!value) throw new Error(`${key} is required for provider '${provider}'`);
  return value;
}

/**
 * Build providers from env (`STT_PROVIDER`, `LLM_PROVIDER`, `TTS_PROVIDER`, `IMAGE_PROVIDER`,
 * `VIDEO_PROVIDER`, `BG_REMOVAL_PROVIDER`, `TRANSLATION_PROVIDER`). Every capability has a
 * deterministic 'mock' implementation so the product runs fully offline. Real providers are
 * registered with the ModelRouter (cheapest adequate first, fallback on failure); when the
 * other LLM/STT vendor also has credentials configured it is added as a fallback, so a
 * sanction/outage of one vendor does not stop the product. `mock` listed next to real providers
 * is only used when every real one is unavailable.
 */
export function createProviders(env: ProviderEnv, opts: CreateProvidersOptions = {}): AiProviders {
  const table: CostTable = { ...DEFAULT_COST_TABLE, ...opts.costTable };
  const fetch = opts.fetch;
  const router = new CostAwareRouter([], opts.router);

  const add = <C extends Capability>(capability: C, provider: CapabilityMap[C], model: string, extra: { fallbackOnly?: boolean; id?: string } = {}) => {
    const entry = lookupCost(table, capability, provider.name, model);
    router.register<C>({ id: extra.id ?? provider.name, capability, provider, model, quality: entry.quality, cost: entry.cost, fallbackOnly: extra.fallbackOnly });
  };
  const costOf = (capability: Capability, provider: string, model: string) => lookupCost(table, capability, provider, model).cost;

  // ---- STT
  const sttPrimary = env.STT_PROVIDER;
  const addOpenAiStt = () => {
    const model = env.STT_MODEL;
    add('stt', new OpenAiCompatibleSttProvider({
      baseUrl: env.STT_OPENAI_BASE_URL ?? env.OPENAI_BASE_URL,
      apiKey: env.STT_OPENAI_API_KEY ?? env.OPENAI_API_KEY,
      model,
      fetch,
      cost: costOf('stt', 'openai-compatible', model),
    }), model);
  };
  if (sttPrimary === 'mock') add('stt', new MockSttProvider(), 'mock');
  else if (sttPrimary === 'whisper-service') {
    add('stt', new WhisperServiceSttProvider({ baseUrl: env.WHISPER_SERVICE_URL, fetch, cost: costOf('stt', 'whisper-service', '*') }), 'faster-whisper');
    if (env.STT_OPENAI_BASE_URL) addOpenAiStt();
  } else addOpenAiStt();

  // ---- LLM
  const anthropic = () =>
    new AnthropicLlmProvider({ baseUrl: env.ANTHROPIC_BASE_URL, apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL, fetch, cost: costOf('llm', 'anthropic', env.ANTHROPIC_MODEL) });
  const openai = () =>
    new OpenAiCompatibleLlmProvider({ baseUrl: env.OPENAI_BASE_URL, apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL, fetch, cost: costOf('llm', 'openai-compatible', env.OPENAI_MODEL) });
  if (env.LLM_PROVIDER === 'mock') add('llm', new MockLlmProvider(), 'mock');
  else if (env.LLM_PROVIDER === 'anthropic') {
    add('llm', anthropic(), env.ANTHROPIC_MODEL);
    if (env.OPENAI_API_KEY) add('llm', openai(), env.OPENAI_MODEL);
  } else {
    add('llm', openai(), env.OPENAI_MODEL);
    if (env.ANTHROPIC_API_KEY) add('llm', anthropic(), env.ANTHROPIC_MODEL);
  }
  const llm = new RoutedLlm(router, opts.defaults);

  // ---- free-form provider lists
  const specs = (value: string, capability: Capability) => {
    const list = parseProviderSpecs(value);
    if (!list.length) throw new Error(`no ${capability} provider configured`);
    const mixed = list.some((s) => s.name !== 'mock') && list.some((s) => s.name === 'mock');
    return list.map((s) => ({ ...s, fallbackOnly: mixed && s.name === 'mock' }));
  };

  for (const s of specs(env.TTS_PROVIDER, 'tts')) {
    if (s.name === 'mock') add('tts', new MockTtsProvider(), 'mock', s);
    else if (s.name === 'openai-compatible') {
      const model = s.model ?? 'tts-1';
      add('tts', new OpenAiCompatibleTtsProvider({ baseUrl: env.TTS_BASE_URL ?? env.OPENAI_BASE_URL, apiKey: env.TTS_API_KEY ?? env.OPENAI_API_KEY, model, fetch, cost: costOf('tts', s.name, model) }), model);
    } else if (s.name === 'http') {
      const model = s.model ?? 'http-tts';
      add('tts', new HttpTtsProvider({ baseUrl: required(env.TTS_BASE_URL, 'TTS_BASE_URL', s.name), apiKey: env.TTS_API_KEY, model: s.model, fetch, cost: costOf('tts', s.name, model) }), model);
    } else throw new Error(`unknown TTS_PROVIDER '${s.name}' (mock | openai-compatible[:model] | http)`);
  }

  for (const s of specs(env.TRANSLATION_PROVIDER, 'translation')) {
    if (s.name === 'mock') add('translation', new MockTranslationProvider(), 'mock', s);
    else if (s.name === 'llm') add('translation', new LlmTranslationProvider(llm), 'llm');
    else throw new Error(`unknown TRANSLATION_PROVIDER '${s.name}' (mock | llm)`);
  }

  for (const s of specs(env.IMAGE_PROVIDER, 'imageGen')) {
    if (s.name === 'mock') add('imageGen', new MockImageGenProvider(), 'mock', s);
    else if (s.name === 'openai-compatible') {
      const model = s.model ?? 'dall-e-3';
      add('imageGen', new OpenAiCompatibleImageProvider({ baseUrl: env.IMAGE_API_URL ?? env.OPENAI_BASE_URL, apiKey: env.IMAGE_API_KEY ?? env.OPENAI_API_KEY, model, fetch, cost: costOf('imageGen', s.name, model) }), model);
    } else throw new Error(`unknown IMAGE_PROVIDER '${s.name}' (mock | openai-compatible[:model])`);
  }

  for (const s of specs(env.VIDEO_PROVIDER, 'videoGen')) {
    if (s.name === 'mock') add('videoGen', new MockVideoGenProvider(), 'mock', s);
    else if (s.name === 'http-async') {
      const model = s.model ?? '*';
      add('videoGen', new AsyncHttpVideoProvider({ baseUrl: required(env.VIDEO_API_URL, 'VIDEO_API_URL', s.name), apiKey: env.VIDEO_API_KEY, model: s.model, fetch, cost: costOf('videoGen', s.name, model) }), s.model ?? 'http-async');
    } else throw new Error(`unknown VIDEO_PROVIDER '${s.name}' (mock | http-async[:model])`);
  }

  for (const s of specs(env.BG_REMOVAL_PROVIDER, 'bgRemoval')) {
    if (s.name === 'mock') add('bgRemoval', new MockBgRemovalProvider(), 'mock', s);
    else if (s.name === 'http') {
      add('bgRemoval', new HttpBgRemovalProvider({ baseUrl: required(env.BG_REMOVAL_API_URL, 'BG_REMOVAL_API_URL', s.name), apiKey: env.BG_REMOVAL_API_KEY, model: s.model, fetch, cost: costOf('bgRemoval', s.name, s.model ?? '*') }), s.model ?? 'rembg');
    } else throw new Error(`unknown BG_REMOVAL_PROVIDER '${s.name}' (mock | http)`);
  }

  for (const c of opts.extraCandidates ?? []) router.register(c);

  return {
    router,
    stt: new RoutedStt(router, opts.defaults),
    tts: new RoutedTts(router, opts.defaults),
    llm,
    translation: new RoutedTranslation(router, opts.defaults),
    imageGen: new RoutedImageGen(router, opts.defaults),
    videoGen: new RoutedVideoGen(router, opts.defaults),
    bgRemoval: new RoutedBgRemoval(router, opts.defaults),
  };
}
