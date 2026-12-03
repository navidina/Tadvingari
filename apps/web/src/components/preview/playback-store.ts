/*
 * Tiny external store for the playhead (updated ~10×/s by the player). Components subscribe with
 * `usePlayback(selector)` so only the parts that show time re-render, not the whole editor.
 */
import { useSyncExternalStore } from 'react';

export interface PlaybackState {
  /** Playhead on the document (uncut) timeline, seconds. */
  docTime: number;
  /** Playhead on the preview (cut) timeline, seconds. */
  previewTime: number;
  /** Preview length (after silence cuts), seconds. */
  duration: number;
  playing: boolean;
  ready: boolean;
  /** Persian error text when the preview failed to load. */
  error: string | null;
}

export interface PlayerControls {
  play(): void;
  pause(): void;
  toggle(): void;
  /** Seek to a document (uncut) time. */
  seekDoc(t: number, opts?: { keepPlaying?: boolean }): void;
  /** Seek to a preview (cut) time. */
  seekPreview(t: number, opts?: { keepPlaying?: boolean }): void;
}

export interface PlaybackStore {
  get(): PlaybackState;
  set(patch: Partial<PlaybackState>): void;
  subscribe(fn: () => void): () => void;
  /** Controls registered by the mounted player (no-ops until then). */
  controls: PlayerControls;
  register(controls: PlayerControls | null): void;
}

const INITIAL: PlaybackState = { docTime: 0, previewTime: 0, duration: 0, playing: false, ready: false, error: null };

export function createPlaybackStore(): PlaybackStore {
  let state = INITIAL;
  const subs = new Set<() => void>();
  let impl: PlayerControls | null = null;
  const pending: { seek: number | null } = { seek: null };
  const controls: PlayerControls = {
    play: () => impl?.play(),
    pause: () => impl?.pause(),
    toggle: () => impl?.toggle(),
    seekDoc: (t, o) => {
      if (impl) impl.seekDoc(t, o);
      else {
        pending.seek = t;
        store.set({ docTime: t });
      }
    },
    seekPreview: (t, o) => impl?.seekPreview(t, o),
  };
  const store: PlaybackStore = {
    get: () => state,
    set(patch) {
      let changed = false;
      for (const k of Object.keys(patch) as (keyof PlaybackState)[]) {
        if (state[k] !== patch[k]) {
          changed = true;
          break;
        }
      }
      if (!changed) return;
      state = { ...state, ...patch };
      for (const fn of subs) fn();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    controls,
    register(c) {
      impl = c;
      if (c && pending.seek !== null) {
        const t = pending.seek;
        pending.seek = null;
        c.seekDoc(t);
      }
    },
  };
  return store;
}

export function usePlaybackState<T>(store: PlaybackStore, selector: (s: PlaybackState) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.get()),
    () => selector(INITIAL),
  );
}
