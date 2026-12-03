'use client';

/*
 * Minimal data-loading hook for client pages: runs `load` when `deps` change, exposes
 * `{ data, error, loading, reload, setData }`, ignores results of superseded runs.
 */
import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';
import { isApiError } from '@/lib/api';

export interface Resource<T> {
  data: T | undefined;
  error: string | null;
  /** Error code from the API (e.g. PLAN_REQUIRED, FORBIDDEN), when any. */
  errorCode: string | null;
  loading: boolean;
  reload(): Promise<void>;
  setData(update: T | ((prev: T | undefined) => T)): void;
}

export function errorText(err: unknown): string {
  if (isApiError(err)) return err.messageFa;
  return 'خطای غیرمنتظره‌ای رخ داد؛ دوباره تلاش کنید.';
}

export function useResource<T>(load: () => Promise<T>, deps: DependencyList, opts: { enabled?: boolean } = {}): Resource<T> {
  const enabled = opts.enabled ?? true;
  const [data, setDataState] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const run = useRef(0);
  const loader = useRef(load);
  loader.current = load;

  const reload = useCallback(async () => {
    const id = ++run.current;
    setLoading(true);
    try {
      const value = await loader.current();
      if (id !== run.current) return;
      setDataState(value);
      setError(null);
      setErrorCode(null);
    } catch (err) {
      if (id !== run.current) return;
      setError(errorText(err));
      setErrorCode(isApiError(err) ? err.code : null);
    } finally {
      if (id === run.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, reload, ...deps]);

  const setData = useCallback((update: T | ((prev: T | undefined) => T)) => {
    setDataState((prev) => (typeof update === 'function' ? (update as (p: T | undefined) => T)(prev) : update));
  }, []);

  return { data, error, errorCode, loading, reload, setData };
}
