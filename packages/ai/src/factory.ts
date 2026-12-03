import type { Env } from '@tadvingari/shared';
import type { AiProviders } from './types';

/**
 * Build providers from env (`STT_PROVIDER`, `LLM_PROVIDER`, `TTS_PROVIDER`, `IMAGE_PROVIDER`,
 * `VIDEO_PROVIDER`, `BG_REMOVAL_PROVIDER`, `TRANSLATION_PROVIDER`). Every capability has a
 * deterministic 'mock' implementation so the product runs fully offline.
 */
export function createProviders(env: Env): AiProviders {
  void env;
  throw new Error('not implemented');
}
