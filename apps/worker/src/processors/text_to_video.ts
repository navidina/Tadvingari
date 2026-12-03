import type { JobProcessor } from '../types';

/**
 * `text_to_video` job: script → TTS → motion/captions → new project, in one step.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processTextToVideo: JobProcessor<'text_to_video'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
