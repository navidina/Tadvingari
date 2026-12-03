import type { JobProcessor } from '../types';

/**
 * `translate` job: translate caption segments (fa ↔ en/ar) and apply them as a new version.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processTranslate: JobProcessor<'translate'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
