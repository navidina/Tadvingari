import type { Capability, CostModel, Workload } from './types';
import { roundUsd } from './util';

/*
 * Provider price list (USD). Used both to estimate a route before calling (ModelRouter) and to
 * compute the actual cost of a served call. Self-hosted providers carry their amortized GPU/CPU
 * cost so the router can compare them with paid APIs. Override via createProviders({ costTable }).
 */

export interface CostEntry {
  cost: CostModel;
  /** 1..5 — relative output quality used by `minQuality` / tier 'best'. */
  quality: number;
}

/** Keys: `<capability>:<provider>:<model>`; `*` as model matches any model of that provider. */
export type CostTable = Record<string, CostEntry>;

export const DEFAULT_COST_TABLE: CostTable = {
  // speech to text
  'stt:mock:*': { cost: {}, quality: 1 },
  'stt:whisper-service:*': { cost: { perMinute: 0.0015 }, quality: 4 },
  'stt:openai-compatible:*': { cost: { perMinute: 0.006 }, quality: 4 },
  'stt:openai-compatible:whisper-1': { cost: { perMinute: 0.006 }, quality: 4 },
  'stt:openai-compatible:gpt-4o-transcribe': { cost: { perMinute: 0.006 }, quality: 5 },
  'stt:openai-compatible:gpt-4o-mini-transcribe': { cost: { perMinute: 0.003 }, quality: 4 },

  // LLMs (per million tokens)
  'llm:mock:*': { cost: {}, quality: 1 },
  'llm:anthropic:*': { cost: { perMillionInputTokens: 2, perMillionOutputTokens: 10 }, quality: 5 },
  'llm:anthropic:claude-opus-5-5': { cost: { perMillionInputTokens: 4, perMillionOutputTokens: 20 }, quality: 5 },
  'llm:anthropic:claude-sonnet-5-5': { cost: { perMillionInputTokens: 2, perMillionOutputTokens: 10 }, quality: 5 },
  'llm:anthropic:claude-sonnet-5': { cost: { perMillionInputTokens: 2, perMillionOutputTokens: 10 }, quality: 5 },
  'llm:anthropic:claude-haiku-5-5': { cost: { perMillionInputTokens: 0.1, perMillionOutputTokens: 0.5 }, quality: 4 },
  'llm:anthropic:claude-sonnet-4-6': { cost: { perMillionInputTokens: 3, perMillionOutputTokens: 15 }, quality: 5 },
  'llm:anthropic:claude-sonnet-4-5': { cost: { perMillionInputTokens: 3, perMillionOutputTokens: 15 }, quality: 5 },
  'llm:anthropic:claude-haiku-4-5': { cost: { perMillionInputTokens: 1, perMillionOutputTokens: 5 }, quality: 4 },
  'llm:openai-compatible:*': { cost: { perMillionInputTokens: 0.5, perMillionOutputTokens: 1.5 }, quality: 3 },
  'llm:openai-compatible:gpt-4o-mini': { cost: { perMillionInputTokens: 0.15, perMillionOutputTokens: 0.6 }, quality: 3 },
  'llm:openai-compatible:gpt-4o': { cost: { perMillionInputTokens: 2.5, perMillionOutputTokens: 10 }, quality: 4 },
  'llm:openai-compatible:gpt-4.1-mini': { cost: { perMillionInputTokens: 0.4, perMillionOutputTokens: 1.6 }, quality: 4 },
  'llm:openai-compatible:gpt-4.1': { cost: { perMillionInputTokens: 2, perMillionOutputTokens: 8 }, quality: 4 },

  // text to speech
  'tts:mock:*': { cost: {}, quality: 1 },
  'tts:openai-compatible:*': { cost: { perMillionCharacters: 15 }, quality: 4 },
  'tts:openai-compatible:tts-1-hd': { cost: { perMillionCharacters: 30 }, quality: 5 },
  'tts:openai-compatible:gpt-4o-mini-tts': { cost: { perMillionCharacters: 12 }, quality: 4 },
  'tts:http:*': { cost: { perMinute: 0.0008 }, quality: 3 },

  // translation (LLM-backed cost is computed from the LLM call itself)
  'translation:mock:*': { cost: {}, quality: 1 },
  'translation:llm-translation:*': { cost: { perMillionCharacters: 6 }, quality: 4 },

  // image generation (per image)
  'imageGen:mock:*': { cost: {}, quality: 1 },
  'imageGen:openai-compatible:*': { cost: { perItem: 0.04 }, quality: 4 },
  'imageGen:openai-compatible:gpt-image-1': { cost: { perItem: 0.042 }, quality: 5 },
  'imageGen:openai-compatible:dall-e-3': { cost: { perItem: 0.04 }, quality: 4 },
  'imageGen:openai-compatible:dall-e-2': { cost: { perItem: 0.02 }, quality: 2 },

  // video generation (per generated second)
  'videoGen:mock:*': { cost: {}, quality: 1 },
  'videoGen:http-async:*': { cost: { perSecond: 0.05 }, quality: 4 },

  // background removal (per image)
  'bgRemoval:mock:*': { cost: {}, quality: 1 },
  'bgRemoval:http:*': { cost: { perItem: 0.0005 }, quality: 4 },
};

const UNKNOWN: CostEntry = { cost: { perRequest: 0 }, quality: 3 };

export function lookupCost(table: CostTable, capability: Capability, provider: string, model: string): CostEntry {
  return table[`${capability}:${provider}:${model}`] ?? table[`${capability}:${provider}:*`] ?? UNKNOWN;
}

/** Default workload when a route request does not give one: one unit of the capability. */
export function defaultWorkload(capability: Capability): Workload {
  switch (capability) {
    case 'stt':
      return { seconds: 60 };
    case 'tts':
      return { seconds: 60, characters: 900 };
    case 'llm':
      return { inputTokens: 2000, outputTokens: 1000 };
    case 'translation':
      return { characters: 1000, inputTokens: 1000, outputTokens: 1000 };
    case 'videoGen':
      return { seconds: 5, count: 1 };
    default:
      return { count: 1 };
  }
}

/** USD cost of a workload under a cost model (all present price components are summed). */
export function computeCost(cost: CostModel, w: Workload): number {
  let usd = cost.perRequest ?? 0;
  const seconds = w.seconds ?? 0;
  if (cost.perMinute) usd += (seconds / 60) * cost.perMinute;
  if (cost.perSecond) usd += seconds * cost.perSecond;
  if (cost.perItem) usd += (w.count ?? 1) * cost.perItem;
  if (cost.perMillionInputTokens) usd += ((w.inputTokens ?? 0) / 1e6) * cost.perMillionInputTokens;
  if (cost.perMillionOutputTokens) usd += ((w.outputTokens ?? 0) / 1e6) * cost.perMillionOutputTokens;
  if (cost.perMillionCharacters) usd += ((w.characters ?? 0) / 1e6) * cost.perMillionCharacters;
  return roundUsd(usd);
}
