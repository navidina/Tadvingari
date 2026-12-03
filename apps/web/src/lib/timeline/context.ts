import { createId } from '@tadvingari/shared';

/**
 * Environment the pure operations need besides the document: media lengths (for trim/speed
 * bounds) and an id factory (deterministic in tests).
 */
export interface TimelineContext {
  /** Length in seconds of a media asset, or null/undefined when unknown (no bound is enforced). */
  mediaDuration?: (assetId: string) => number | null | undefined;
  /** Id generator; defaults to `createId(prefix)` from @tadvingari/shared. */
  newId?: (prefix: 'clp' | 'trk') => string;
}

export function newIdFrom(ctx: TimelineContext | undefined, prefix: 'clp' | 'trk'): string {
  return ctx?.newId ? ctx.newId(prefix) : createId(prefix);
}

/** Deterministic id factory for tests and demos: clp_1, clp_2, trk_1 … */
export function sequentialIds(start = 1): (prefix: 'clp' | 'trk') => string {
  const counters: Record<string, number> = {};
  return (prefix) => {
    counters[prefix] = (counters[prefix] ?? start - 1) + 1;
    return `${prefix}_${counters[prefix]}`;
  };
}
