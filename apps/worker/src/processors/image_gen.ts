import type { JobProcessor } from '../types';

/**
 * `image_gen` job: generate images with the routed provider and store them as assets.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processImageGen: JobProcessor<'image_gen'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
