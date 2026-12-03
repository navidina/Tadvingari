import type { JobProcessor } from '../types';

/**
 * `tts` job: synthesize Persian speech and store it as an audio asset.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processTts: JobProcessor<'tts'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
