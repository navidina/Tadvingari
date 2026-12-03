import type { JobProcessor } from '../types';

/**
 * `director` job: LLM builds a ProjectDoc from templates out of a Persian brief.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processDirector: JobProcessor<'director'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
