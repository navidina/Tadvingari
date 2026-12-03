'use client';

/*
 * One AI operation in the editor: live token estimate for the current request (shown before
 * running), run → job followed over SSE (state lives in the editor context, so it survives panel
 * switches), and errors mapped to UI states (402 → top-up call to action).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AiJobType } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';
import type { OpEstimate } from './api';
import { useEditor, type TrackedJob } from './editor-context';
import { FlushError } from './autosave';

export interface AiOpError {
  code: string;
  messageFa: string;
  /** Tokens needed / available (402 INSUFFICIENT_TOKENS). */
  required?: number;
  available?: number;
  topUpPath?: string;
}

export function toAiOpError(err: unknown): AiOpError {
  if (err instanceof FlushError) return { code: 'UNSAVED', messageFa: err.messageFa };
  if (isApiError(err)) {
    const d = (err.details ?? {}) as { required?: number; available?: number; topUp?: { webPath?: string } };
    return {
      code: err.code,
      messageFa: err.messageFa,
      ...(typeof d.required === 'number' ? { required: d.required } : {}),
      ...(typeof d.available === 'number' ? { available: d.available } : {}),
      ...(err.status === 402 || err.code === 'INSUFFICIENT_TOKENS' ? { topUpPath: d.topUp?.webPath ?? '/wallet' } : {}),
    };
  }
  return { code: 'INTERNAL', messageFa: 'خطای پیش‌بینی‌نشده‌ای رخ داد؛ دوباره تلاش کنید.' };
}

export interface UseAiOpOptions {
  /** Save pending edits first so the job sees the latest document (ops on the project). */
  flushFirst?: boolean;
  /** Debounce for re-estimating while the user types (ms). */
  estimateDelayMs?: number;
}

export interface AiOpState {
  estimate: OpEstimate | null;
  estimating: boolean;
  /** Request is incomplete/invalid (estimate not possible yet). */
  estimateError: AiOpError | null;
  starting: boolean;
  error: AiOpError | null;
  job: TrackedJob | undefined;
  running: boolean;
  run(): Promise<boolean>;
  dismiss(): void;
  refreshEstimate(): void;
}

/**
 * @param body request body for `POST /v1/ai/<op>` (null = not ready, e.g. empty prompt).
 * `bodyKey` must change whenever the body changes (memo key for re-estimation).
 */
export function useAiOp(op: AiJobType, body: Record<string, unknown> | null, bodyKey: string, opts: UseAiOpOptions = {}): AiOpState {
  const { api, teamId, jobs, trackJob, clearJob, flush, refreshWallet } = useEditor();
  const [estimate, setEstimate] = useState<OpEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [estimateError, setEstimateError] = useState<AiOpError | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<AiOpError | null>(null);
  const [tick, setTick] = useState(0);
  const bodyRef = useRef(body);
  bodyRef.current = body;

  useEffect(() => {
    const b = bodyRef.current;
    if (!b) {
      setEstimate(null);
      setEstimateError(null);
      return;
    }
    let alive = true;
    setEstimating(true);
    const t = setTimeout(
      () => {
        api.estimateOp(op, b, { teamId }).then(
          (e) => {
            if (!alive) return;
            setEstimate(e);
            setEstimateError(null);
            setEstimating(false);
          },
          (err: unknown) => {
            if (!alive) return;
            setEstimate(null);
            setEstimateError(toAiOpError(err));
            setEstimating(false);
          },
        );
      },
      opts.estimateDelayMs ?? 0,
    );
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [api, op, bodyKey, teamId, tick, opts.estimateDelayMs]);

  const job = jobs[op];
  const running = !!job && (job.status === 'queued' || job.status === 'running');

  const run = useCallback(async () => {
    const b = bodyRef.current;
    if (!b) return false;
    setStarting(true);
    setError(null);
    try {
      if (opts.flushFirst) await flush();
      const res = await api.runOp(op, b, { teamId });
      trackJob(res.job, res.reservedTokens);
      void refreshWallet();
      return true;
    } catch (err) {
      setError(toAiOpError(err));
      if (isApiError(err) && err.status === 402) void refreshWallet();
      return false;
    } finally {
      setStarting(false);
    }
  }, [api, op, teamId, flush, trackJob, refreshWallet, opts.flushFirst]);

  const dismiss = useCallback(() => {
    setError(null);
    if (job && job.status !== 'queued' && job.status !== 'running') clearJob(op);
  }, [job, clearJob, op]);

  return {
    estimate,
    estimating,
    estimateError,
    starting,
    error,
    job,
    running,
    run,
    dismiss,
    refreshEstimate: () => setTick((x) => x + 1),
  };
}
