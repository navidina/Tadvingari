import { act, document, keydown, render, window } from './dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyProjectDoc, type ProjectDoc } from '@tadvingari/shared';
import { Timeline } from '@/components/timeline';
import { isBehindModal } from '@/lib/timeline';

function docWithClip(): ProjectDoc {
  return {
    ...emptyProjectDoc('9:16'),
    duration: 8,
    tracks: [
      {
        id: 'trk_v',
        kind: 'video',
        clips: [
          { id: 'clp_v', kind: 'video', assetId: 'a1', start: 0, duration: 8, mediaStart: 0, speed: 1, volume: 1, fit: 'cover', transform: { x: 50, y: 50, scale: 1, rotation: 0, opacity: 1 } },
        ],
      },
    ],
  };
}

/** A portal-like aria-modal dialog with a focused button, as the editor's Export dialog renders. */
function openModal(): { button: HTMLElement; close(): void } {
  const overlay = document.createElement('div');
  overlay.innerHTML = '<div role="dialog" aria-modal="true"><button data-testid="quality">۷۲۰p</button></div>';
  document.body.appendChild(overlay);
  const button = overlay.querySelector('button') as unknown as HTMLElement;
  button.focus();
  return { button, close: () => overlay.remove() };
}

describe('global timeline shortcuts', () => {
  let cleanup: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await cleanup?.();
    cleanup = null;
  });

  async function mount() {
    const onChange = vi.fn();
    const onUndo = vi.fn();
    const view = await render(
      <Timeline doc={docWithClip()} onChange={onChange} currentTime={4} onSeek={() => undefined} selection={['clp_v']} onSelect={() => undefined} onUndo={onUndo} onRedo={() => undefined} canUndo />,
    );
    cleanup = () => view.unmount();
    return { onChange, onUndo };
  }

  it('act on the selection when no modal is open', async () => {
    const { onChange, onUndo } = await mount();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    await act(async () => void keydown(outside, { key: 'Delete', code: 'Delete' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    await act(async () => void keydown(outside, { key: 'z', code: 'KeyZ', ctrlKey: true }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    outside.remove();
  });

  it('do nothing to the document behind an open modal dialog', async () => {
    const { onChange, onUndo } = await mount();
    const modal = openModal();
    for (const k of [
      { key: 'Delete', code: 'Delete' },
      { key: 'Backspace', code: 'Backspace' },
      { key: 's', code: 'KeyS' },
      { key: 'd', code: 'KeyD', ctrlKey: true },
      { key: 'a', code: 'KeyA', ctrlKey: true },
      { key: 'z', code: 'KeyZ', ctrlKey: true },
    ]) {
      const e = await act(async () => keydown(modal.button, k));
      expect(e.defaultPrevented, k.code).toBe(false);
    }
    // Also when focus is not inside the modal (e.g. it fell back to <body>).
    await act(async () => void keydown(document.body, { key: 'Delete', code: 'Delete' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(onUndo).not.toHaveBeenCalled();
    modal.close();
  });
});

describe('isBehindModal (shared by the timeline and the editor undo/redo/play shortcuts)', () => {
  it('detects a target inside, or any open, aria-modal dialog', () => {
    const plain = document.createElement('button');
    document.body.appendChild(plain);
    expect(isBehindModal(plain)).toBe(false);
    expect(isBehindModal(window)).toBe(false);
    const modal = openModal();
    expect(isBehindModal(modal.button)).toBe(true);
    expect(isBehindModal(plain)).toBe(true);
    expect(isBehindModal(window)).toBe(true);
    modal.close();
    // A non-modal popover (the timeline's shortcut help) does not block shortcuts.
    const pop = document.createElement('div');
    pop.setAttribute('role', 'dialog');
    document.body.appendChild(pop);
    expect(isBehindModal(plain)).toBe(false);
    pop.remove();
    plain.remove();
  });
});
