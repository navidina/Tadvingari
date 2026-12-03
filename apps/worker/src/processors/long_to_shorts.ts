import type { JobProcessor } from '../types';

/**
 * `long_to_shorts` job: pick the best moments of a long video and create several short projects.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processLongToShorts: JobProcessor<'long_to_shorts'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
