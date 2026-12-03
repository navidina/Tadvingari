import type { JobProcessor } from '../types';

/**
 * `bg_remove` job: remove the background of an image asset (PNG with alpha).
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processBgRemove: JobProcessor<'bg_remove'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
