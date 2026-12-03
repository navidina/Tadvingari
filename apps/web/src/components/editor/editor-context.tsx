'use client';

/*
 * Editor state for one project: the document with undo/redo (command stack), debounced
 * autosave with conflict handling, media URLs for the preview, the media library, wallet,
 * background jobs (AI ops + renders, followed live over SSE) and the playback store.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  isTerminalJobStatus,
  type AiJobType,
  type AssetDto,
  type JobType,
  type PlanId,
  type ProjectDoc,
  type ProjectDto,
  type TemplateMeta,
} from '@tadvingari/shared';
import { listTemplates } from '@tadvingari/templates';
import { useTimelineHistory } from '@/components/timeline';
import { useAuth } from '@/lib/auth-context';
import { isApiError } from '@/lib/api';
import { missingAssetIds, previewAssetIds, type PreviewAssetMap } from '@/lib/preview';
import { createPlaybackStore, type PlaybackStore } from '@/components/preview/playback-store';
import { createEditorApi, type AssetUrlInfo, type EditorApi, type JobView, type ProjectDetail, type WalletSummary } from './api';
import { AutosaveController, FlushError, type AutosaveState } from './autosave';
import { snapshotFromJob, watchJob, type JobSnapshot } from './jobs';
import { mergeServerChange, PROJECT_MUTATING_OPS } from './merge';
import { useToast } from './ui';

export interface TrackedJob extends JobSnapshot {
  type: JobType;
  /** Tokens reserved when the job started (0 for free/confirmation ops). */
  reservedTokens: number;
  startedAt: number;
}

export interface ChangeOptions {
  coalesceKey?: string;
}

export interface EditorContextValue {
  api: EditorApi;
  project: ProjectDto;
  teamId: string | null;
  canEdit: boolean;
  plan: PlanId;
  /** Free plan: preview shows the export watermark. */
  watermark: boolean;

  doc: ProjectDoc;
  apply(doc: ProjectDoc, labelFa: string, options?: ChangeOptions): void;
  undo(): void;
  redo(): void;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;

  save: AutosaveState;
  /** Save pending edits now; resolves to the current version id. Throws FlushError. */
  flush(): Promise<string | null>;
  resolveConflict(choice: 'mine' | 'server'): Promise<void>;
  retrySave(): void;
  /** Replace the document with a server version (restore, aspect change) — undoable. */
  adoptServerDoc(doc: ProjectDoc, versionId: string | null, labelFa: string): void;
  renameProject(title: string): Promise<void>;
  setProject(p: ProjectDto): void;

  /** Playback URLs of assets referenced by the document / library. */
  assetUrls: PreviewAssetMap & Readonly<Record<string, AssetUrlInfo | undefined>>;
  library: AssetDto[];
  libraryLoading: boolean;
  refreshLibrary(): Promise<void>;
  addAssets(assets: AssetDto[]): void;

  templates: TemplateMeta[];
  wallet: WalletSummary | null;
  refreshWallet(): Promise<void>;

  jobs: Partial<Record<JobType, TrackedJob>>;
  /** Follow a job just created (from `POST /v1/ai/<op>` or export). */
  trackJob(job: JobView, reservedTokens: number): void;
  clearJob(type: JobType): void;

  playback: PlaybackStore;
  selection: readonly string[];
  setSelection(ids: string[]): void;
}

const EditorContext = createContext<EditorContextValue | null>(null);

export function useEditor(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error('useEditor must be used inside <EditorProvider>');
  return ctx;
}

export type LoadState = { status: 'loading' } | { status: 'error'; messageFa: string; code: string } | { status: 'ready'; detail: ProjectDetail };

/** Load a project once (and on retry). */
export function useProjectLoader(api: EditorApi, projectId: string, enabled: boolean): [LoadState, () => void] {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setState({ status: 'loading' });
    api.getProject(projectId).then(
      (detail) => alive && setState({ status: 'ready', detail }),
      (err: unknown) => {
        if (!alive) return;
        const code = isApiError(err) ? err.code : 'INTERNAL';
        setState({ status: 'error', code, messageFa: isApiError(err) ? err.messageFa : 'بارگذاری پروژه انجام نشد.' });
      },
    );
    return () => {
      alive = false;
    };
  }, [api, projectId, enabled, attempt]);
  return [state, useCallback(() => setAttempt((a) => a + 1), [])];
}

export function EditorProvider({ detail, api, children }: { detail: ProjectDetail; api: EditorApi; children: ReactNode }) {
  const { user } = useAuth();
  const toast = useToast();
  const history = useTimelineHistory(detail.doc);
  const { doc } = history;
  const docRef = useRef(doc);
  docRef.current = doc;
  const [project, setProject] = useState<ProjectDto>(detail.project);
  const teamId = project.teamId;
  const plan: PlanId = user?.plan ?? 'free';
  const canEdit = detail.permissions.canEdit;

  // ---------------------------------------------------------------- autosave
  const [save, setSave] = useState<AutosaveState>({ status: 'saved', baseVersionId: detail.version?.id ?? null, lastSavedAt: null, messageFa: null, conflictVersionId: null });
  const autosave = useMemo(
    () =>
      new AutosaveController({
        doc: detail.doc,
        baseVersionId: detail.version?.id ?? null,
        onState: setSave,
        save: async (d, base) => {
          const res = await api.saveDoc(detail.project.id, { doc: d, baseVersionId: base });
          setProject(res.project);
          return { versionId: res.version.id };
        },
      }),
    [api, detail],
  );
  useEffect(() => () => autosave.dispose(), [autosave]);
  useEffect(() => {
    if (canEdit) autosave.update(doc);
  }, [autosave, doc, canEdit]);
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (autosave.isDirty) {
        void autosave.flush().catch(() => undefined);
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [autosave]);

  const flush = useCallback(() => autosave.flush(), [autosave]);
  const adoptServerDoc = useCallback(
    (next: ProjectDoc, versionId: string | null, labelFa: string) => {
      autosave.resetTo(next, versionId);
      history.apply(next, labelFa);
    },
    [autosave, history],
  );
  const resolveConflict = useCallback(
    async (choice: 'mine' | 'server') => {
      if (choice === 'mine') {
        await autosave.overwrite();
        return;
      }
      const fresh = await api.getProject(project.id);
      setProject(fresh.project);
      autosave.resetTo(fresh.doc, fresh.version?.id ?? null);
      history.reset(fresh.doc);
      toast.show('آخرین نسخهٔ ذخیره‌شده بارگذاری شد.', 'info');
    },
    [api, autosave, history, project.id, toast],
  );

  const renameProject = useCallback(
    async (title: string) => {
      const res = await api.renameProject(project.id, title);
      setProject(res.project);
    },
    [api, project.id],
  );

  // ---------------------------------------------------------------- assets
  const [assetUrls, setAssetUrls] = useState<Record<string, AssetUrlInfo>>({});
  const assetUrlsRef = useRef(assetUrls);
  assetUrlsRef.current = assetUrls;
  const pendingIds = useRef(new Set<string>());
  const [library, setLibrary] = useState<AssetDto[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(true);

  const resolveUrls = useCallback(
    async (ids: string[], force = false) => {
      const todo = ids.filter((id) => (force || !assetUrlsRef.current[id]?.url) && !pendingIds.current.has(id));
      if (!todo.length) return;
      todo.forEach((id) => pendingIds.current.add(id));
      try {
        for (let i = 0; i < todo.length; i += 200) {
          const { assets } = await api.assetUrls(todo.slice(i, i + 200));
          setAssetUrls((m) => ({ ...m, ...assets }));
        }
      } catch {
        // retried on the next document change / refresh tick
      } finally {
        todo.forEach((id) => pendingIds.current.delete(id));
      }
    },
    [api],
  );

  useEffect(() => {
    const missing = missingAssetIds(doc, assetUrls);
    if (missing.length) void resolveUrls(missing);
  }, [doc, assetUrls, resolveUrls]);

  // Signed URLs expire (SIGNED_URL_TTL_SEC); refresh the ones in use well before that.
  useEffect(() => {
    const t = setInterval(() => void resolveUrls(previewAssetIds(docRef.current), true), 30 * 60_000);
    return () => clearInterval(t);
  }, [resolveUrls]);

  const addAssets = useCallback((assets: AssetDto[]) => {
    setLibrary((lib) => {
      const ids = new Set(assets.map((a) => a.id));
      return [...assets, ...lib.filter((a) => !ids.has(a.id))];
    });
    setAssetUrls((m) => {
      const next = { ...m };
      for (const a of assets) {
        next[a.id] = { url: a.url, thumbnailUrl: a.thumbnailUrl, mime: a.mime, kind: a.kind, durationSec: a.durationSec, width: a.width, height: a.height };
      }
      return next;
    });
  }, []);

  const refreshLibrary = useCallback(async () => {
    setLibraryLoading(true);
    try {
      const res = await api.listAssets({}, { teamId });
      const ready = res.items.filter((a) => a.status === 'ready');
      setLibrary(ready);
      addAssets(ready);
    } catch {
      // keep the previous list
    } finally {
      setLibraryLoading(false);
    }
  }, [api, teamId, addAssets]);
  useEffect(() => void refreshLibrary(), [refreshLibrary]);

  // ---------------------------------------------------------------- wallet
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const refreshWallet = useCallback(async () => {
    try {
      setWallet(await api.wallet({ teamId }));
    } catch {
      setWallet(null);
    }
  }, [api, teamId]);
  useEffect(() => void refreshWallet(), [refreshWallet]);

  // ---------------------------------------------------------------- jobs
  const [jobs, setJobs] = useState<Partial<Record<JobType, TrackedJob>>>({});
  const watchers = useRef(new Map<string, () => void>());
  useEffect(() => {
    const w = watchers.current;
    return () => {
      for (const stop of w.values()) stop();
      w.clear();
    };
  }, []);

  const onJobDone = useCallback(
    async (type: JobType, snap: JobSnapshot) => {
      if (type !== 'render') void refreshWallet();
      if (snap.status !== 'succeeded') return;
      const output = (snap.output ?? {}) as { versionId?: string; projectId?: string; assetId?: string; assetIds?: string[] };
      if (type !== 'render' && PROJECT_MUTATING_OPS.includes(type as AiJobType) && output.versionId && (!output.projectId || output.projectId === project.id)) {
        try {
          const fresh = await api.getProject(project.id);
          setProject(fresh.project);
          const serverDoc = fresh.doc;
          const label = { transcribe: 'زیرنویس خودکار', silence_cut: 'برش خودکار سکوت', translate: 'ترجمهٔ زیرنویس', tts: 'صداگذاری', dub: 'دوبله', director: 'کارگردان هوشمند' }[type as 'transcribe'] ?? 'تغییر هوش مصنوعی';
          if (!autosave.isDirty) {
            autosave.resetTo(serverDoc, fresh.version?.id ?? null);
            history.apply(serverDoc, label);
          } else {
            autosave.rebase(fresh.version?.id ?? null, serverDoc);
            history.apply(mergeServerChange(docRef.current, serverDoc, type as AiJobType), label);
          }
        } catch (err) {
          toast.show(isApiError(err) ? err.messageFa : 'به‌روزرسانی پروژه انجام نشد؛ صفحه را تازه کنید.', 'error');
        }
      }
      if (output.assetId || output.assetIds?.length) void refreshLibrary();
    },
    [api, autosave, history, project.id, refreshLibrary, refreshWallet, toast],
  );

  const trackJob = useCallback(
    (job: JobView, reservedTokens: number) => {
      const type = job.type;
      watchers.current.get(type)?.();
      const base: TrackedJob = { ...snapshotFromJob(job), type, reservedTokens, startedAt: Date.now() };
      setJobs((j) => ({ ...j, [type]: base }));
      if (isTerminalJobStatus(job.status)) {
        void onJobDone(type, base);
        return;
      }
      const stop = watchJob(api, job.id, {
        onUpdate: (snap) => setJobs((j) => (j[type]?.jobId === snap.jobId ? { ...j, [type]: { ...j[type]!, ...snap } } : j)),
        onDone: (snap) => {
          watchers.current.delete(type);
          void onJobDone(type, snap);
        },
      });
      watchers.current.set(type, stop);
    },
    [api, onJobDone],
  );

  const clearJob = useCallback((type: JobType) => {
    watchers.current.get(type)?.();
    watchers.current.delete(type);
    setJobs((j) => {
      const next = { ...j };
      delete next[type];
      return next;
    });
  }, []);

  // Resume jobs of this project that are still running (page reload during a transcription).
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const status of ['running', 'queued', 'awaiting_confirmation'] as const) {
        try {
          const res = await api.listJobs({ projectId: project.id, status });
          if (!alive) return;
          for (const job of res.items) trackJob(job, job.tokensReserved);
        } catch {
          // non-critical
        }
      }
    })();
    return () => {
      alive = false;
    };
    // Only on mount for this project.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  // ---------------------------------------------------------------- misc
  const templates = useMemo(() => listTemplates().map((t) => t.meta), []);
  const playback = useMemo(() => createPlaybackStore(), []);
  const [selection, setSelection] = useState<readonly string[]>([]);

  const apply = useCallback(
    (next: ProjectDoc, label: string, options?: ChangeOptions) => {
      if (!canEdit) return;
      history.apply(next, label, options);
    },
    [canEdit, history],
  );

  const value = useMemo<EditorContextValue>(
    () => ({
      api,
      project,
      teamId,
      canEdit,
      plan,
      watermark: plan === 'free',
      doc,
      apply,
      undo: history.undo,
      redo: history.redo,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      undoLabel: history.undoLabel,
      redoLabel: history.redoLabel,
      save,
      flush,
      resolveConflict,
      retrySave: () => autosave.retry(),
      adoptServerDoc,
      renameProject,
      setProject,
      assetUrls,
      library,
      libraryLoading,
      refreshLibrary,
      addAssets,
      templates,
      wallet,
      refreshWallet,
      jobs,
      trackJob,
      clearJob,
      playback,
      selection,
      setSelection: (ids) => setSelection(ids),
    }),
    [api, project, teamId, canEdit, plan, doc, apply, history, save, flush, resolveConflict, autosave, adoptServerDoc, renameProject, assetUrls, library, libraryLoading, refreshLibrary, addAssets, templates, wallet, refreshWallet, jobs, trackJob, clearJob, playback, selection],
  );

  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}

export { FlushError, createEditorApi };
