import type { JobProcessor } from '../types';

/**
 * `dub` job: translate + TTS to produce a dubbed audio track.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processDub: JobProcessor<'dub'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
