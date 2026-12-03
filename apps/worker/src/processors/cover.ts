import type { JobProcessor } from '../types';

/**
 * `cover` job: compose a cover/thumbnail image from a frame/title.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processCover: JobProcessor<'cover'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
