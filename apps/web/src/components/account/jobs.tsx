'use client';

/*
 * Jobs list with live status: every unfinished job is watched over SSE (`/v1/jobs/:id/events`,
 * via the editor's watchJob helper which falls back to polling) and patched in place.
 */
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isTerminalJobStatus, JOB_STATUS_LABELS_FA, JOB_TYPE_LABELS_FA, type JobStatus } from '@tadvingari/shared';
import { createEditorApi } from '@/components/editor/api';
import { watchJob, type JobSnapshot } from '@/components/editor/jobs';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import type { JobListItem } from '@/lib/api/workspace';
import { faNum, faRelative } from '../ui/format';
import { IconAlert, IconCheck, IconClock, IconDownload, IconFilm } from '../ui/icons';
import { useFeedback } from '../ui/overlay';
import { Badge, Button, type BadgeTone } from '../ui/primitives';
import { errorText } from './use-resource';
import { useApis } from './workspace';
import { applySnapshot } from './job-state';

export { applySnapshot };

export const JOB_STATUS_TONE: Record<JobStatus, BadgeTone> = {
  awaiting_confirmation: 'warning',
  queued: 'neutral',
  running: 'info',
  succeeded: 'success',
  failed: 'danger',
  canceled: 'neutral',
};


/**
 * Keeps `jobs` live: subscribes to every non-terminal job; when one finishes, `onFinished` is
 * called (e.g. to reload the list for the download link, or refresh the wallet).
 */
export function useLiveJobs(initial: JobListItem[] | undefined, onFinished?: (job: JobSnapshot) => void): JobListItem[] {
  const { client } = useAuth();
  const editorApi = useMemo(() => createEditorApi(client), [client]);
  const [jobs, setJobs] = useState<JobListItem[]>(initial ?? []);
  const [messages, setMessages] = useState<Record<string, string>>({});
  const watchers = useRef(new Map<string, () => void>());
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;

  useEffect(() => setJobs(initial ?? []), [initial]);

  useEffect(() => {
    const active = new Set(jobs.filter((j) => !isTerminalJobStatus(j.status) && j.status !== 'awaiting_confirmation').map((j) => j.id));
    for (const [id, stop] of watchers.current) {
      if (!active.has(id)) {
        stop();
        watchers.current.delete(id);
      }
    }
    for (const id of active) {
      if (watchers.current.has(id)) continue;
      const stop = watchJob(editorApi, id, {
        onUpdate: (s) => {
          setJobs((prev) => prev.map((j) => applySnapshot(j, s)));
          if (s.messageFa) setMessages((m) => ({ ...m, [id]: s.messageFa ?? '' }));
        },
        onDone: (s) => finishedRef.current?.(s),
      });
      watchers.current.set(id, stop);
    }
  }, [jobs, editorApi]);

  useEffect(() => {
    const map = watchers.current;
    return () => {
      for (const stop of map.values()) stop();
      map.clear();
    };
  }, []);

  return useMemo(() => jobs.map((j) => (messages[j.id] && !isTerminalJobStatus(j.status) ? { ...j, statusLabelFa: messages[j.id] ?? j.statusLabelFa } : j)), [jobs, messages]);
}

function outputProjectId(job: JobListItem): string | null {
  const out = job.output as { projectId?: unknown; shorts?: { projectId?: unknown }[] } | null;
  if (out && typeof out.projectId === 'string') return out.projectId;
  if (out && Array.isArray(out.shorts) && typeof out.shorts[0]?.projectId === 'string') return out.shorts[0].projectId;
  return job.projectId;
}

export function JobRow({ job, onChanged }: { job: JobListItem; onChanged?: () => void }) {
  const apis = useApis();
  const { toast, confirm } = useFeedback();
  const [busy, setBusy] = useState(false);
  const terminal = isTerminalJobStatus(job.status);
  const projectId = outputProjectId(job);
  const shorts = (job.output as { shorts?: { projectId: string; title: string }[] } | null)?.shorts;

  const cancel = async () => {
    if (!(await confirm({ title: 'لغو این کار؟', body: 'توکن رزروشده به کیف پول برمی‌گردد.', confirmLabel: 'لغو کار', danger: true }))) return;
    setBusy(true);
    try {
      await apis.workspace.cancelJob(job.id);
      toast('کار لغو شد.', 'success');
      onChanged?.();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const confirmRun = async () => {
    setBusy(true);
    try {
      await apis.workspace.confirmJob(job.id);
      toast('کار تأیید و در صف قرار گرفت.', 'success');
      onChanged?.();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <li data-testid={`job-${job.id}`} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span
          className={cn(
            'grid size-11 shrink-0 place-items-center rounded-xl',
            job.status === 'succeeded'
              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
              : job.status === 'failed'
                ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                : 'bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-200',
          )}
        >
          {job.status === 'succeeded' ? <IconCheck /> : job.status === 'failed' ? <IconAlert /> : job.type === 'render' ? <IconFilm /> : <IconClock />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{job.typeLabelFa || JOB_TYPE_LABELS_FA[job.type]}</span>
            <Badge tone={JOB_STATUS_TONE[job.status]}>{JOB_STATUS_LABELS_FA[job.status]}</Badge>
            {job.tokensCharged > 0 ? <span className="text-xs text-fg-muted">{faNum(job.tokensCharged)} توکن</span> : job.tokensReserved > 0 ? <span className="text-xs text-fg-muted">{faNum(job.tokensReserved)} توکن رزرو</span> : null}
          </div>
          <p className="mt-0.5 text-xs text-fg-muted">{faRelative(job.createdAt)}</p>
          {!terminal && job.status !== 'awaiting_confirmation' ? (
            <div className="mt-2.5">
              <div className="flex items-center justify-between text-xs text-fg-muted">
                <span>{job.statusLabelFa}</span>
                <span>{faNum(Math.round(job.progress))}٪</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress)}>
                <div className="h-full rounded-full bg-gradient-to-l from-brand-400 to-brand-600 transition-[width] duration-500" style={{ width: `${Math.max(3, Math.min(100, job.progress))}%` }} />
              </div>
            </div>
          ) : null}
          {job.status === 'failed' && job.error ? <p className="mt-1.5 text-sm text-danger">{job.error.messageFa}</p> : null}
          {shorts && shorts.length > 1 && job.status === 'succeeded' ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {shorts.map((s, i) => (
                <Link key={s.projectId} href={`/editor/${s.projectId}`} className="rounded-full bg-surface-muted px-2.5 py-1 text-xs font-medium hover:bg-brand-50 dark:hover:bg-brand-900/40">
                  {s.title || `ریلز ${faNum(i + 1)}`}
                </Link>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">
        {job.download ? (
          <a href={job.download.url} download={job.download.filename} className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-control)] bg-emerald-600 px-3 text-sm font-bold text-white hover:bg-emerald-700">
            <IconDownload size={16} /> دانلود
          </a>
        ) : null}
        {projectId && job.status === 'succeeded' ? (
          <Link href={`/editor/${projectId}`} className="inline-flex h-9 items-center rounded-[var(--radius-control)] border border-border px-3 text-sm font-bold hover:bg-surface-muted">
            باز کردن پروژه
          </Link>
        ) : null}
        {job.status === 'awaiting_confirmation' ? (
          <Button size="sm" onClick={confirmRun} loading={busy}>
            تأیید و اجرا
          </Button>
        ) : null}
        {!terminal ? (
          <Button size="sm" variant="ghost" onClick={cancel} loading={busy}>
            لغو
          </Button>
        ) : null}
      </div>
    </li>
  );
}
