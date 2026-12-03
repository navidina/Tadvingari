import type { ProcessorContext } from '../types';

/**
 * Throttled progress for synchronous callbacks (renderer, per-item loops): maps 0..100 into
 * [from, to] and writes at most every `minIntervalMs`. Cancellation surfaces through `ctx.signal`
 * (the runner aborts it), so write errors are only logged here.
 */
export function progressReporter(ctx: ProcessorContext, from: number, to: number, messageFa?: string, minIntervalMs = 700) {
  let lastAt = 0;
  let lastPct = -1;
  let inflight: Promise<void> = Promise.resolve();
  const report = (pct: number, force = false) => {
    const mapped = Math.round((from + ((to - from) * Math.max(0, Math.min(100, pct))) / 100) * 10) / 10;
    const now = Date.now();
    if (!force && (mapped <= lastPct || now - lastAt < minIntervalMs)) return;
    lastAt = now;
    lastPct = mapped;
    inflight = inflight
      .then(() => ctx.progress(mapped, messageFa))
      .catch((err: unknown) => ctx.log.debug({ err }, 'progress update skipped'));
  };
  return {
    report,
    /** Wait for queued writes. */
    flush: () => inflight,
  };
}
