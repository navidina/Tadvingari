import type { JobProcessor } from '../types';

/**
 * `render` job: compile the project version with @tadvingari/composer, render with @tadvingari/renderer, upload the mp4 as an asset, record render minutes.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processRender: JobProcessor<'render'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
