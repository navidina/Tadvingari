import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyProjectDoc, type ProjectDoc } from '@tadvingari/shared';
import { ApiError } from '@/lib/api';
import { AutosaveController, FlushError, type AutosaveState } from './autosave';

const doc = (duration: number): ProjectDoc => ({ ...emptyProjectDoc('9:16'), duration });

function setup(save: (doc: ProjectDoc, base: string | null) => Promise<{ versionId: string }>) {
  const states: AutosaveState[] = [];
  const initial = doc(0);
  const ctl = new AutosaveController({ save, baseVersionId: 'v0', doc: initial, delayMs: 100, onState: (s) => states.push(s), retryMs: [50] });
  return { ctl, states, initial };
}

describe('AutosaveController', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('debounces edits and saves the latest doc with the base version', async () => {
    const save = vi.fn(async (_d: ProjectDoc, base: string | null) => ({ versionId: `${base}+` }));
    const { ctl, states } = setup(save);
    ctl.update(doc(1));
    ctl.update(doc(2));
    const last = doc(3);
    ctl.update(last);
    expect(states.at(-1)?.status).toBe('dirty');
    await vi.advanceTimersByTimeAsync(99);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toBe(last);
    expect(save.mock.calls[0]![1]).toBe('v0');
    expect(ctl.snapshot).toMatchObject({ status: 'saved', baseVersionId: 'v0+' });
  });

  it('saves edits made during an in-flight save right after it', async () => {
    let resolve!: (v: { versionId: string }) => void;
    const save = vi.fn((_d: ProjectDoc, _b: string | null) => new Promise<{ versionId: string }>((r) => (resolve = r)));
    const { ctl } = setup(save);
    ctl.update(doc(1));
    await vi.advanceTimersByTimeAsync(100);
    expect(save).toHaveBeenCalledTimes(1);
    const second = doc(2);
    ctl.update(second);
    resolve({ versionId: 'v1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctl.snapshot.status).toBe('dirty');
    await vi.advanceTimersByTimeAsync(100);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![0]).toBe(second);
    expect(save.mock.calls[1]![1]).toBe('v1');
    resolve({ versionId: 'v2' });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctl.snapshot).toMatchObject({ status: 'saved', baseVersionId: 'v2' });
  });

  it('stops on a version conflict and can overwrite or reload', async () => {
    const save = vi.fn(async (_d: ProjectDoc, base: string | null) => {
      if (base === 'v0') throw new ApiError(409, 'VERSION_CONFLICT', 'نسخهٔ جدیدتر', { currentVersionId: 'v9' });
      return { versionId: 'v10' };
    });
    const { ctl } = setup(save);
    ctl.update(doc(1));
    await vi.advanceTimersByTimeAsync(100);
    expect(ctl.snapshot).toMatchObject({ status: 'conflict', conflictVersionId: 'v9' });
    ctl.update(doc(2));
    await vi.advanceTimersByTimeAsync(500);
    expect(save).toHaveBeenCalledTimes(1);
    await expect(ctl.flush()).rejects.toBeInstanceOf(FlushError);
    await ctl.overwrite();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![1]).toBe('v9');
    expect(ctl.snapshot).toMatchObject({ status: 'saved', baseVersionId: 'v10' });

    ctl.update(doc(5));
    const server = doc(7);
    ctl.resetTo(server, 'v11');
    expect(ctl.snapshot).toMatchObject({ status: 'saved', baseVersionId: 'v11' });
    expect(ctl.isDirty).toBe(false);
  });

  it('retries network failures with back-off', async () => {
    let fail = true;
    const save = vi.fn(async () => {
      if (fail) throw new ApiError(0, 'NETWORK_ERROR', 'قطع');
      return { versionId: 'v1' };
    });
    const { ctl } = setup(save);
    ctl.update(doc(1));
    await vi.advanceTimersByTimeAsync(100);
    expect(ctl.snapshot.status).toBe('offline');
    fail = false;
    await vi.advanceTimersByTimeAsync(50);
    expect(ctl.snapshot).toMatchObject({ status: 'saved', baseVersionId: 'v1' });
  });

  it('flush saves immediately and returns the version id', async () => {
    const save = vi.fn(async () => ({ versionId: 'v1' }));
    const { ctl } = setup(save);
    await expect(ctl.flush()).resolves.toBe('v0');
    ctl.update(doc(1));
    await expect(ctl.flush()).resolves.toBe('v1');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('marks client errors as error (no retry) and returns to saved when undone', async () => {
    const save = vi.fn(async () => {
      throw new ApiError(400, 'VALIDATION_ERROR', 'نامعتبر');
    });
    const { ctl, initial } = setup(save);
    ctl.update(doc(1));
    await vi.advanceTimersByTimeAsync(100);
    expect(ctl.snapshot).toMatchObject({ status: 'error', messageFa: 'نامعتبر' });
    ctl.update(initial);
    expect(ctl.snapshot.status).toBe('saved');
  });

  it('rebase onto the version that caused the conflict (own AI job) clears it and saves on top', async () => {
    // The worker saved v2 for the user's own job; the debounced autosave raced it with base v0.
    const save = vi.fn(async (_d: ProjectDoc, base: string | null) => {
      if (base !== 'v2') throw new ApiError(409, 'VERSION_CONFLICT', 'نسخهٔ جدیدتر', { currentVersionId: 'v2' });
      return { versionId: 'v3' };
    });
    const { ctl } = setup(save);
    const local = doc(1);
    ctl.update(local);
    await vi.advanceTimersByTimeAsync(100);
    expect(ctl.snapshot).toMatchObject({ status: 'conflict', conflictVersionId: 'v2' });

    // onJobDone: the job's version is now known; local edits are merged onto it.
    const serverDoc = doc(2);
    ctl.rebase('v2', serverDoc);
    expect(ctl.snapshot).toMatchObject({ status: 'dirty', baseVersionId: 'v2', conflictVersionId: null, messageFa: null });
    const merged = doc(3);
    ctl.update(merged);
    await vi.advanceTimersByTimeAsync(100);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]![0]).toBe(merged);
    expect(save.mock.calls[1]![1]).toBe('v2');
    expect(ctl.snapshot).toMatchObject({ status: 'saved', baseVersionId: 'v3' });
  });

  it('keeps a conflict caused by someone else when rebasing onto another version', async () => {
    const save = vi.fn(async () => {
      throw new ApiError(409, 'VERSION_CONFLICT', 'نسخهٔ جدیدتر', { currentVersionId: 'v7' });
    });
    const { ctl } = setup(save);
    ctl.update(doc(1));
    await vi.advanceTimersByTimeAsync(100);
    ctl.rebase('v2', doc(2));
    expect(ctl.snapshot).toMatchObject({ status: 'conflict', conflictVersionId: 'v7' });
  });

  it('retries on top of the rebased version when a save in flight loses to the own job', async () => {
    let release!: () => void;
    const save = vi.fn(async (_d: ProjectDoc, base: string | null) => {
      if (base === 'v0') {
        await new Promise<void>((r) => (release = r));
        throw new ApiError(409, 'VERSION_CONFLICT', 'نسخهٔ جدیدتر', { currentVersionId: 'v2' });
      }
      return { versionId: 'v3' };
    });
    const { ctl } = setup(save);
    ctl.update(doc(1));
    await vi.advanceTimersByTimeAsync(100);
    expect(ctl.snapshot.status).toBe('saving');
    ctl.rebase('v2', doc(2));
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(ctl.snapshot.status).toBe('dirty');
    await vi.advanceTimersByTimeAsync(100);
    expect(save.mock.calls[1]![1]).toBe('v2');
    expect(ctl.snapshot).toMatchObject({ status: 'saved', baseVersionId: 'v3' });
  });
});
