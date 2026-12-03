import type { JobProcessor } from '../types';

/**
 * `transcribe` job: extract audio, run STT (word timestamps), normalize Persian text, store a transcript and optionally apply captions to the project.
 * Return `{ output, tokensCharged?, provider?, providerCostUsd? }`; the runner updates the DB row,
 * publishes progress and settles/releases the token reservation.
 */
export const processTranscribe: JobProcessor<'transcribe'> = async (ctx) => {
  void ctx;
  throw new Error('not implemented');
};
