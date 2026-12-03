import type { JobProcessor } from '../types';

/**
 * `silence_cut` job: detect silences with ffmpeg and write `cuts` into a new project version.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processSilenceCut: JobProcessor<'silence_cut'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
