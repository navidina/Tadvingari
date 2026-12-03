'use client';

import { useCallback, useMemo, useState } from 'react';
import type { ProjectDoc } from '@tadvingari/shared';
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redo as redoState,
  redoLabel,
  undo as undoState,
  undoLabel,
  type HistoryState,
} from '@/lib/timeline';

export interface ChangeOptions {
  /** Consecutive changes with the same key within 1 s become one undo step (typing, sliders). */
  coalesceKey?: string;
}

export interface TimelineHistory {
  doc: ProjectDoc;
  /** Record a change (use as the Timeline/Inspector `onChange`). */
  apply: (doc: ProjectDoc, label: string, options?: ChangeOptions) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  /** Replace the document and clear history (e.g. after loading a project version). */
  reset: (doc: ProjectDoc) => void;
}

/** Undo/redo state for a ProjectDoc built on the pure history helpers in `@/lib/timeline`. */
export function useTimelineHistory(initial: ProjectDoc | (() => ProjectDoc)): TimelineHistory {
  const [state, setState] = useState<HistoryState<ProjectDoc>>(() => createHistory(typeof initial === 'function' ? initial() : initial));
  const apply = useCallback((doc: ProjectDoc, label: string, options?: ChangeOptions) => {
    setState((s) => {
      const opts: { coalesceKey?: string; now: number } = { now: Date.now() };
      if (options?.coalesceKey) opts.coalesceKey = options.coalesceKey;
      return pushHistory(s, doc, label, opts);
    });
  }, []);
  const undo = useCallback(() => setState((s) => undoState(s)), []);
  const redo = useCallback(() => setState((s) => redoState(s)), []);
  const reset = useCallback((doc: ProjectDoc) => setState(createHistory(doc)), []);
  return useMemo(
    () => ({
      doc: state.present.value,
      apply,
      undo,
      redo,
      canUndo: canUndo(state),
      canRedo: canRedo(state),
      undoLabel: undoLabel(state),
      redoLabel: redoLabel(state),
      reset,
    }),
    [state, apply, undo, redo, reset],
  );
}
