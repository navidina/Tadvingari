import type { CloseOptions, RunningWorkers } from './runner';
import type { RunningScheduler } from './scheduler';

export interface ShutdownParts {
  scheduler: Pick<RunningScheduler, 'close'> | null;
  running: Pick<RunningWorkers, 'close'>;
  log: { warn: (o: object, m: string) => void };
}

/**
 * Stop a worker process: job workers and the maintenance scheduler close *concurrently*. Closing
 * the scheduler first used to wait for a long maintenance task (monthly grants over every user…)
 * before running jobs even got their grace period, so the forced exit hit them mid-run: they were
 * neither finished nor re-queued and only came back as stalled jobs.
 */
export async function shutdownWorkers(parts: ShutdownParts, opts: CloseOptions & { schedulerTimeoutMs?: number } = {}): Promise<void> {
  await Promise.all([
    parts.scheduler?.close({ timeoutMs: opts.schedulerTimeoutMs ?? 10_000 }).catch((err: unknown) => parts.log.warn({ err }, 'scheduler close failed')),
    // Running jobs get the grace period to finish; the rest are re-queued (not failed, no refund needed).
    parts.running.close({ graceMs: opts.graceMs ?? 30_000 }),
  ]);
}
