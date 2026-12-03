/**
 * @tadvingari/ai — provider interfaces, implementations (mock, whisper-service, OpenAI-compatible,
 * Anthropic, …), the cost-aware ModelRouter and Persian text post-processing. Node-only.
 */
export * from './types';
export { createProviders, parseProviderSpecs, type CreateProvidersOptions, type ProviderEnv, type ProviderSpec } from './factory';
export { CostAwareRouter, type RouterOptions } from './router';
export { DEFAULT_COST_TABLE, computeCost, defaultWorkload, lookupCost, type CostEntry, type CostTable } from './costs';
export { ProviderError, AllProvidersFailedError, NoProviderAvailableError, isAbortError, kindForStatus, type ProviderErrorKind } from './errors';
export type { FetchLike } from './http';

// providers
export { MockSttProvider } from './providers/mock/stt';
export { MockTtsProvider, MOCK_VOICES } from './providers/mock/tts';
export { MockLlmProvider } from './providers/mock/llm';
export { MockImageGenProvider, MockVideoGenProvider, MockBgRemovalProvider, MockTranslationProvider, renderMockImage } from './providers/mock/media';
export { WhisperServiceSttProvider, OpenAiCompatibleSttProvider, buildSttResult, type HttpProviderOptions } from './providers/stt';
export { AnthropicLlmProvider, OpenAiCompatibleLlmProvider, type AnthropicOptions, type OpenAiChatOptions } from './providers/llm';
export { OpenAiCompatibleTtsProvider, HttpTtsProvider, splitForTts, type OpenAiTtsOptions, type HttpTtsOptions } from './providers/tts';
export {
  OpenAiCompatibleImageProvider,
  AsyncHttpVideoProvider,
  HttpBgRemovalProvider,
  closestSize,
  type OpenAiImageOptions,
  type AsyncVideoOptions,
  type HttpBgRemovalOptions,
} from './providers/media';
export { RoutedStt, RoutedTts, RoutedLlm, RoutedTranslation, RoutedImageGen, RoutedVideoGen, RoutedBgRemoval } from './routed';

// Persian text processing
export { normalizePersian, fixPersianPunctuation, normalizeTranscriptWords, autoPunctuateWords, wordsToText, type TranscriptNormalizeOptions } from './text/persian';
export { groupWordsIntoSegments, segmentsToWords, segmentText, distributeWords, wrapLines, type SegmentOptions } from './text/segment';

// prompts + schemas
export { runStructured, extractJson, embedInput, readEmbeddedInput, type StructuredResult, type StructuredCall } from './prompts/structured';
export { summarizeTemplateCatalog, coerceParams, type TemplateCatalogEntry, type CatalogParam, type CatalogOptions } from './prompts/catalog';
export {
  MUSIC_MOODS,
  directorPlanSchema,
  directorSceneSchema,
  buildDirectorPrompt,
  sanitizeDirectorPlan,
  generateDirectorPlan,
  type MusicMood,
  type DirectorPlan,
  type DirectorScene,
  type DirectorPromptInput,
  type DirectorAssetRef,
  type SanitizedPlan,
} from './prompts/director';
export {
  PERSIAN_WORDS_PER_SEC,
  videoScriptSchema,
  scriptSceneSchema,
  buildTextToVideoPrompt,
  sanitizeVideoScript,
  generateVideoScript,
  speakingTimeSec,
  scriptNarration,
  type VideoScript,
  type ScriptScene,
  type TextToVideoPromptInput,
  type SanitizedScript,
} from './prompts/text-to-video';
export {
  highlightsSchema,
  highlightClipSchema,
  buildHighlightsPrompt,
  sanitizeHighlights,
  heuristicHighlights,
  selectHighlights,
  parseTranscriptLines,
  type HighlightClip,
  type HighlightPromptInput,
} from './prompts/highlights';
export { translationOutputSchema, buildTranslationPrompt, LlmTranslationProvider, translateSegments, type LlmTranslationOptions } from './prompts/translate';
export { spellingOutputSchema, buildSpellingPrompt, correctTranscriptSpelling, type SpellingCorrectionResult } from './prompts/spelling';
export { coverDesignSchema, buildCoverPrompt, fallbackCoverDesign, generateCoverDesign, TEXT_PLACEMENTS, type CoverDesign, type CoverPromptInput } from './prompts/cover';

// product links
export type { ProductInfo, ProductPrice } from './product/types';
export { extractProductFromHtml, findPersianPrices, parsePriceNumber, decodeEntities } from './product/extract';
export { fetchProductPage, fetchHtml, ProductFetchError, toProviderError, type FetchProductOptions } from './product/fetch';
export { assertSafeUrl, assertSafeUrlSyntax, isPrivateAddress, guardedLookup, SsrfBlockedError, type UrlGuardOptions } from './net/ssrf';
export { guardedFetch } from './net/guarded-fetch';

// media helpers
export { encodeWav, wavDurationSec, concatWav, encodePng, pngSize, sniffImageMime } from './media/encode';
export { detectVoiceActivity, probeDurationSec, probeBytesDurationSec, parseSilenceDetect, invertRegions, type VoiceActivity, type Region } from './media/ffmpeg';
