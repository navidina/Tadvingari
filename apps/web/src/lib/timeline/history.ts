import { HISTORY_LIMIT } from './constants';

/**
 * Pure undo/redo stack. `present` is the current value; `label` describes the change that
 * produced it (shown as «واگرد: …» tooltips). Consecutive pushes with the same `coalesceKey`
 * within `coalesceMs` merge into one undo step (typing in the inspector, slider drags).
 */
export interface HistoryEntry<T> {
  value: T;
  label: string;
}

export interface HistoryState<T> {
  past: HistoryEntry<T>[];
  present: HistoryEntry<T>;
  future: HistoryEntry<T>[];
  lastKey: string | null;
  lastAt: number;
}

export function createHistory<T>(value: T, label = ''): HistoryState<T> {
  return { past: [], present: { value, label }, future: [], lastKey: null, lastAt: 0 };
}

export interface PushOptions {
  coalesceKey?: string;
  /** ms timestamp (pass Date.now()); required for coalescing. */
  now?: number;
  coalesceMs?: number;
  limit?: number;
}

export function pushHistory<T>(state: HistoryState<T>, value: T, label: string, options: PushOptions = {}): HistoryState<T> {
  if (Object.is(value, state.present.value)) return state;
  const now = options.now ?? 0;
  const key = options.coalesceKey ?? null;
  const window = options.coalesceMs ?? 1000;
  if (key !== null && key === state.lastKey && now - state.lastAt <= window && state.future.length === 0) {
    return { ...state, present: { value, label }, lastAt: now };
  }
  const limit = options.limit ?? HISTORY_LIMIT;
  const past = [...state.past, state.present];
  if (past.length > limit) past.splice(0, past.length - limit);
  return { past, present: { value, label }, future: [], lastKey: key, lastAt: now };
}

export const canUndo = <T>(s: HistoryState<T>): boolean => s.past.length > 0;
export const canRedo = <T>(s: HistoryState<T>): boolean => s.future.length > 0;

export function undo<T>(state: HistoryState<T>): HistoryState<T> {
  if (!canUndo(state)) return state;
  const past = state.past.slice(0, -1);
  return { past, present: state.past[state.past.length - 1]!, future: [state.present, ...state.future], lastKey: null, lastAt: 0 };
}

export function redo<T>(state: HistoryState<T>): HistoryState<T> {
  if (!canRedo(state)) return state;
  const [next, ...future] = state.future;
  return { past: [...state.past, state.present], present: next!, future, lastKey: null, lastAt: 0 };
}

/** Label of the step `undo` would revert / `redo` would re-apply. */
export const undoLabel = <T>(s: HistoryState<T>): string | null => (canUndo(s) ? s.present.label : null);
export const redoLabel = <T>(s: HistoryState<T>): string | null => (canRedo(s) ? s.future[0]!.label : null);
