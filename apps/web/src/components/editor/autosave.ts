/*
 * Debounced autosave with optimistic concurrency. Every edit calls `update(doc)`; after
 * `delayMs` of quiet the latest document is PUT with the version it was edited from
 * (`baseVersionId`). Edits made while a save is in flight are saved right after it. A 409
 * VERSION_CONFLICT stops autosaving until the user picks «load the server version» (`resetTo`) or
 * «keep mine» (`overwrite`). Network failures retry with back-off.
 */
import type { ProjectDoc } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'offline' | 'error' | 'conflict';

export interface AutosaveState {
  status: SaveStatus;
  baseVersionId: string | null;
  lastSavedAt: number | null;
  /** Persian error text for `error`/`offline`. */
  messageFa: string | null;
  /** Version that won the race (409 details), for `conflict`. */
  conflictVersionId: string | null;
}

export interface SaveFn {
  (doc: ProjectDoc, baseVersionId: string | null): Promise<{ versionId: string }>;
}

export interface AutosaveOptions {
  save: SaveFn;
  baseVersionId: string | null;
  doc: ProjectDoc;
  onState(state: AutosaveState): void;
  delayMs?: number;
  now?: () => number;
  /** Back-off for network failures (ms). */
  retryMs?: readonly number[];
}

export class AutosaveController {
  private state: AutosaveState;
  private savedDoc: ProjectDoc;
  private latest: ProjectDoc;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<void> | null = null;
  private retries = 0;
  private disposed = false;
  private readonly delayMs: number;
  private readonly now: () => number;
  private readonly retryMs: readonly number[];

  constructor(private readonly opts: AutosaveOptions) {
    this.delayMs = opts.delayMs ?? 1200;
    this.now = opts.now ?? Date.now;
    this.retryMs = opts.retryMs ?? [3000, 8000, 20000, 60000];
    this.savedDoc = opts.doc;
    this.latest = opts.doc;
    this.state = { status: 'saved', baseVersionId: opts.baseVersionId, lastSavedAt: null, messageFa: null, conflictVersionId: null };
  }

  get snapshot(): AutosaveState {
    return this.state;
  }

  get baseVersionId(): string | null {
    return this.state.baseVersionId;
  }

  get isDirty(): boolean {
    return this.latest !== this.savedDoc;
  }

  private set(patch: Partial<AutosaveState>) {
    this.state = { ...this.state, ...patch };
    if (!this.disposed) this.opts.onState(this.state);
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number) {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, ms);
  }

  /** Record the current document (call on every change). */
  update(doc: ProjectDoc): void {
    this.latest = doc;
    if (this.state.status === 'conflict') return;
    if (doc === this.savedDoc) {
      if (!this.inflight) {
        this.clearTimer();
        if (this.state.status !== 'saved') this.set({ status: 'saved', messageFa: null });
      }
      return;
    }
    if (!this.inflight && this.state.status !== 'dirty') this.set({ status: 'dirty', messageFa: null });
    if (!this.inflight) this.schedule(this.delayMs);
  }

  private async run(): Promise<void> {
    if (this.disposed || this.inflight || this.state.status === 'conflict') return;
    const doc = this.latest;
    if (doc === this.savedDoc) {
      this.set({ status: 'saved' });
      return;
    }
    this.set({ status: 'saving', messageFa: null });
    const base = this.state.baseVersionId;
    this.inflight = (async () => {
      try {
        const { versionId } = await this.opts.save(doc, base);
        this.savedDoc = doc;
        this.retries = 0;
        this.set({ status: this.latest === doc ? 'saved' : 'dirty', baseVersionId: versionId, lastSavedAt: this.now(), messageFa: null });
      } catch (err) {
        if (isApiError(err) && err.code === 'VERSION_CONFLICT') {
          const details = err.details as { currentVersionId?: string | null } | undefined;
          const current = details?.currentVersionId ?? null;
          if (current && current !== base && current === this.state.baseVersionId) {
            // Rebased onto the winning version while this save was in flight: retry on top of it.
            this.set({ status: 'dirty', messageFa: null });
            return;
          }
          this.set({ status: 'conflict', conflictVersionId: current, messageFa: err.messageFa });
          return;
        }
        const network = isApiError(err) ? err.isNetworkError || err.status >= 500 : true;
        const messageFa = isApiError(err) ? err.messageFa : 'ذخیره انجام نشد.';
        if (network) {
          const wait = this.retryMs[Math.min(this.retries, this.retryMs.length - 1)]!;
          this.retries++;
          this.set({ status: 'offline', messageFa });
          this.schedule(wait);
        } else {
          this.set({ status: 'error', messageFa });
        }
      } finally {
        this.inflight = null;
      }
    })();
    await this.inflight;
    if (!this.disposed && this.state.status === 'dirty') this.schedule(this.delayMs);
  }

  /** Save now (if needed) and wait for it; throws when the document could not be saved. */
  async flush(): Promise<string | null> {
    this.clearTimer();
    if (this.inflight) await this.inflight;
    if (this.isDirty && this.state.status !== 'conflict') await this.run();
    if (this.inflight) await this.inflight;
    if (this.state.status === 'conflict') throw new FlushError('conflict', this.state.messageFa ?? 'نسخهٔ جدیدتری از این پروژه ذخیره شده است.');
    if (this.isDirty) throw new FlushError('unsaved', this.state.messageFa ?? 'تغییرات ذخیره نشد؛ اتصال را بررسی کنید.');
    return this.state.baseVersionId;
  }

  /** The document and version now on the server (load, restore, server-side job, conflict reload). */
  resetTo(doc: ProjectDoc, versionId: string | null): void {
    this.clearTimer();
    this.savedDoc = doc;
    this.latest = doc;
    this.retries = 0;
    this.set({ status: 'saved', baseVersionId: versionId, conflictVersionId: null, messageFa: null, lastSavedAt: this.now() });
  }

  /** Treat `versionId` as the base (server already has an equivalent doc) without touching local edits. */
  rebase(versionId: string | null, serverDoc?: ProjectDoc): void {
    if (serverDoc) this.savedDoc = serverDoc;
    if (this.state.status === 'conflict' && versionId && versionId === this.state.conflictVersionId) {
      // The version that won the race is the one we now build on (the user's own AI job saved it
      // while an autosave was pending): not a real conflict — save the local edits on top of it.
      this.set({ status: this.latest === this.savedDoc ? 'saved' : 'dirty', baseVersionId: versionId, conflictVersionId: null, messageFa: null });
      if (this.latest !== this.savedDoc && !this.inflight) this.schedule(this.delayMs);
      return;
    }
    this.set({ baseVersionId: versionId });
    this.update(this.latest);
  }

  /** Resolve a conflict by saving the local document on top of the winning version. */
  async overwrite(): Promise<void> {
    if (this.state.status !== 'conflict') return;
    this.set({ status: 'dirty', baseVersionId: this.state.conflictVersionId, conflictVersionId: null });
    await this.run();
  }

  /** Retry after an `error`. */
  retry(): void {
    if (this.state.status === 'error' || this.state.status === 'offline') this.schedule(0);
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }
}

export class FlushError extends Error {
  constructor(
    readonly reason: 'conflict' | 'unsaved',
    readonly messageFa: string,
  ) {
    super(reason);
    this.name = 'FlushError';
  }
}
