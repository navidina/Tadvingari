import type { CaptionSegment, Language } from '@tadvingari/shared';

/** Every provider call reports its actual USD cost so jobs can store `provider_cost_usd`. */
export interface CostReport {
  /** Provider id that served the call (e.g. 'mock', 'whisper-service', 'anthropic'). */
  provider: string;
  /** Model id used by the provider (e.g. 'large-v3', 'claude-sonnet-5-5'); provider name for mocks. */
  model: string;
  /** Actual USD cost of the call (cost table × usage). */
  costUsd: number;
}

/** `{provider, model, costUsd}` of any provider result (what jobs store as provider/provider_cost_usd). */
export type Usage = CostReport;

// --- Speech to text ---------------------------------------------------------
export interface SttInput {
  /** Local audio file (16 kHz mono wav preferred) — worker extracts it with renderer.extractAudio. */
  filePath: string;
  language: Language;
  /** Known media duration (used by mocks and for cost estimates). */
  durationSec?: number;
  /** Domain words to bias recognition (brand names, product names). */
  prompt?: string;
}
export interface SttResult extends CostReport {
  language: Language;
  durationSec: number;
  text: string;
  /** Word-level timestamps grouped into caption segments. */
  segments: CaptionSegment[];
}
export interface SttProvider {
  readonly name: string;
  transcribe(input: SttInput, signal?: AbortSignal): Promise<SttResult>;
}

// --- Text to speech ---------------------------------------------------------
export interface TtsVoice {
  id: string;
  nameFa: string;
  language: Language;
  gender: 'female' | 'male' | 'neutral';
}
export interface TtsInput {
  text: string;
  language: Language;
  voice?: string;
  /** 0.5..2 */
  speed?: number;
}
export interface TtsResult extends CostReport {
  audio: Uint8Array;
  mime: string;
  durationSec: number;
  /** Optional word timings (for auto-captions of generated voice-over). */
  words?: { text: string; start: number; end: number }[];
  /** Characters billed. */
  characters: number;
}
export interface TtsProvider {
  readonly name: string;
  listVoices(language?: Language): TtsVoice[];
  synthesize(input: TtsInput, signal?: AbortSignal): Promise<TtsResult>;
}

// --- LLM --------------------------------------------------------------------
export interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
}
/** Structured tasks with prompt builders in `./prompts` (mock LLM answers them deterministically). */
export type LlmTask = 'director' | 'text_to_video' | 'highlights' | 'translate' | 'spelling' | 'cover' | 'generic';

export interface LlmInput {
  system?: string;
  messages: LlmMessage[];
  maxTokens?: number;
  /** Ignored by providers/models that reject sampling parameters (Anthropic). */
  temperature?: number;
  /** Ask for a single JSON object response. */
  json?: boolean;
  /** Optional JSON Schema of the expected object (sent as structured-output format where supported). */
  jsonSchema?: Record<string, unknown>;
  /** Which structured task this prompt is (routing/analytics hint; the mock LLM uses it). */
  task?: LlmTask;
}
export interface LlmResult extends CostReport {
  text: string;
  usage: { inputTokens: number; outputTokens: number };
  model: string;
}
export interface LlmProvider {
  readonly name: string;
  complete(input: LlmInput, signal?: AbortSignal): Promise<LlmResult>;
}

// --- Translation --------------------------------------------------------------
export interface TranslationInput {
  texts: string[];
  source: Language;
  target: Language;
  /** Short context (video topic) to improve consistency. */
  context?: string;
}
export interface TranslationResult extends CostReport {
  /** Same length and order as `texts`. */
  texts: string[];
}
export interface TranslationProvider {
  readonly name: string;
  translate(input: TranslationInput, signal?: AbortSignal): Promise<TranslationResult>;
}

// --- Image generation -------------------------------------------------------
export interface ImageGenInput {
  prompt: string;
  width: number;
  height: number;
  count: number;
  style?: string;
}
export interface GeneratedImage {
  data: Uint8Array;
  mime: string;
  width: number;
  height: number;
}
export interface ImageGenResult extends CostReport {
  images: GeneratedImage[];
}
export interface ImageGenProvider {
  readonly name: string;
  generate(input: ImageGenInput, signal?: AbortSignal): Promise<ImageGenResult>;
}

// --- Video generation -------------------------------------------------------
export interface VideoGenInput {
  prompt: string;
  durationSec: number;
  width: number;
  height: number;
  /** Optional first frame / reference image. */
  image?: { data: Uint8Array; mime: string };
}
export interface VideoGenResult extends CostReport {
  video: Uint8Array;
  mime: string;
  durationSec: number;
}
export interface VideoGenProvider {
  readonly name: string;
  /** USD estimate before running (expensive op requires user confirmation). */
  estimateCostUsd(input: Pick<VideoGenInput, 'durationSec' | 'width' | 'height'>): number;
  generate(input: VideoGenInput, signal?: AbortSignal): Promise<VideoGenResult>;
}

// --- Background removal -----------------------------------------------------
export interface BgRemovalInput {
  image: Uint8Array;
  mime: string;
}
export interface BgRemovalResult extends CostReport {
  /** PNG with alpha. */
  image: Uint8Array;
  mime: 'image/png';
}
export interface BgRemovalProvider {
  readonly name: string;
  removeBackground(input: BgRemovalInput, signal?: AbortSignal): Promise<BgRemovalResult>;
}

// --- Router -----------------------------------------------------------------
export interface CapabilityMap {
  stt: SttProvider;
  tts: TtsProvider;
  llm: LlmProvider;
  translation: TranslationProvider;
  imageGen: ImageGenProvider;
  videoGen: VideoGenProvider;
  bgRemoval: BgRemovalProvider;
}
export type Capability = keyof CapabilityMap;

/** Expected size of a call, used to estimate cost before choosing a provider. */
export interface Workload {
  /** Media seconds (STT input, TTS output, generated video). */
  seconds?: number;
  /** Items (images, background removals, videos). */
  count?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** Characters of text (TTS, translation). */
  characters?: number;
}

export interface RouteRequest {
  /** 'cheap' = cheapest sufficient option (default); 'best' = highest quality first. */
  tier?: 'cheap' | 'best';
  language?: string;
  /** Skip providers that recently failed / are known unavailable (sanctions, outages). */
  exclude?: string[];
  /** Minimum quality score (1 = rough … 5 = best available). Default 0 (any). */
  minQuality?: number;
  /** Maximum estimated USD for `workload`; more expensive candidates are skipped. */
  maxCostUsd?: number;
  /** Size of the call used for cost estimates (defaults to one unit of the capability). */
  workload?: Workload;
}

/** USD prices of one provider/model. Every present field is summed for a workload. */
export interface CostModel {
  perRequest?: number;
  perMinute?: number;
  perSecond?: number;
  perItem?: number;
  perMillionInputTokens?: number;
  perMillionOutputTokens?: number;
  perMillionCharacters?: number;
}

export interface RouteCandidate<C extends Capability = Capability> {
  /** Unique id within the capability (defaults to `provider.name`). */
  id: string;
  capability: C;
  provider: CapabilityMap[C];
  model: string;
  /** 1..5 */
  quality: number;
  cost: CostModel;
  /** Supported languages; undefined = all. */
  languages?: readonly Language[];
  /** Only used when every regular candidate is unavailable (e.g. mock in a mixed chain). */
  fallbackOnly?: boolean;
}

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface ProviderHealth {
  capability: Capability;
  id: string;
  state: CircuitState;
  consecutiveFailures: number;
  /** epoch ms until which the circuit stays open */
  openUntil?: number;
  lastError?: string;
}

export interface CostTotals {
  capability: Capability;
  provider: string;
  model: string;
  calls: number;
  failures: number;
  costUsd: number;
}

/**
 * Picks the cheapest sufficient provider per capability, with fallback to the next candidate when
 * one fails. Removes hard dependency on any single (foreign) provider.
 */
export interface ModelRouter {
  pick<C extends Capability>(capability: C, req?: RouteRequest): CapabilityMap[C];
  candidates<C extends Capability>(capability: C): CapabilityMap[C][];
  /** Ordered candidates that satisfy `req` (first = what `pick` returns). */
  plan<C extends Capability>(capability: C, req?: RouteRequest): RouteCandidate<C>[];
  /** Run `fn` with the picked provider, falling back to the next candidate on failure. */
  withFallback<C extends Capability, R>(capability: C, fn: (p: CapabilityMap[C]) => Promise<R>, req?: RouteRequest): Promise<R>;
  /** Record a provider failure (circuit breaker). */
  reportFailure(capability: Capability, provider: string, error?: unknown): void;
  reportSuccess(capability: Capability, provider: string): void;
  /** Add a served call's cost to the running totals (done automatically by `withFallback`). */
  recordCost(capability: Capability, report: CostReport): void;
  estimateCostUsd(capability: Capability, providerId: string, workload?: Workload): number;
  health(): ProviderHealth[];
  costs(): CostTotals[];
}

/** All providers configured for this process. Capability fields route through `router` with fallback. */
export interface AiProviders extends CapabilityMap {
  router: ModelRouter;
}
