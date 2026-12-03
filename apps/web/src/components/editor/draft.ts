/*
 * Local copy of unsaved editor changes. When the session ends (refresh token revoked/expired) the
 * editor is about to be replaced by the login page and autosave can no longer reach the server, so
 * the dirty document is kept in localStorage and offered again when the project is reopened. A
 * draft is restored only on top of the version it was edited from; if someone saved a newer
 * version meanwhile it is dropped (restoring it would silently overwrite their work).
 */
import { projectDocSchema, type ProjectDoc } from '@tadvingari/shared';

export interface LocalDraft {
  projectId: string;
  /** Version the edits were made on (`AutosaveController.baseVersionId`). */
  baseVersionId: string | null;
  doc: ProjectDoc;
  savedAt: number;
}

export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const DRAFT_KEY_PREFIX = 'tadv.editor.draft.';
/** Drafts older than this are discarded. */
export const DRAFT_MAX_AGE_MS = 7 * 24 * 3600_000;

export const draftKey = (projectId: string) => `${DRAFT_KEY_PREFIX}${projectId}`;

/** `window.localStorage`, or null (SSR, private mode, blocked storage). */
export function browserDraftStorage(): DraftStorage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Store the draft; false when storage is unavailable or full. */
export function saveLocalDraft(storage: DraftStorage | null, draft: LocalDraft): boolean {
  if (!storage) return false;
  try {
    storage.setItem(draftKey(draft.projectId), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearLocalDraft(storage: DraftStorage | null, projectId: string): void {
  try {
    storage?.removeItem(draftKey(projectId));
  } catch {
    // ignore
  }
}

export type DraftLookup = { kind: 'none' } | { kind: 'restore'; draft: LocalDraft } | { kind: 'stale'; draft: LocalDraft };

/**
 * The draft of a project, removed from storage. `restore` when it was edited on the project's
 * current version, `stale` when the project moved on (or the draft is too old/corrupt → `none`).
 */
export function takeLocalDraft(storage: DraftStorage | null, projectId: string, currentVersionId: string | null, now = Date.now()): DraftLookup {
  if (!storage) return { kind: 'none' };
  let raw: string | null = null;
  try {
    raw = storage.getItem(draftKey(projectId));
  } catch {
    return { kind: 'none' };
  }
  if (!raw) return { kind: 'none' };
  clearLocalDraft(storage, projectId);
  let draft: LocalDraft;
  try {
    draft = JSON.parse(raw) as LocalDraft;
  } catch {
    return { kind: 'none' };
  }
  if (!draft || typeof draft !== 'object' || draft.projectId !== projectId) return { kind: 'none' };
  if (!(now - Number(draft.savedAt) <= DRAFT_MAX_AGE_MS)) return { kind: 'none' };
  const doc = projectDocSchema.safeParse(draft.doc);
  if (!doc.success) return { kind: 'none' };
  draft = { ...draft, doc: doc.data };
  return draft.baseVersionId === currentVersionId ? { kind: 'restore', draft } : { kind: 'stale', draft };
}
