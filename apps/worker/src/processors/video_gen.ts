import type { JobProcessor } from '../types';

/**
 * `video_gen` job: generate a short clip (expensive: preview → awaiting_confirmation → final).
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processVideoGen: JobProcessor<'video_gen'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
