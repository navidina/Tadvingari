import { act, byTestId, document, keydown, render, wait } from './dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from '@/components/editor/ui';
import { Modal } from '@/components/ui/overlay';

/**
 * Callers pass inline `onClose` closures and re-render often (e.g. every export progress event).
 * A re-render must not restore focus to the opener and then refocus the first button.
 */
type Kind = 'editor Dialog' | 'dashboard Modal';
function Host({ kind, tick, onClose }: { kind: Kind; tick: number; onClose: () => void }) {
  const body = (
    <>
      <p>{tick}</p>
      <button data-testid="cancel-render">لغو رندر</button>
    </>
  );
  return kind === 'editor Dialog' ? (
    <Dialog open onClose={() => onClose()} title="خروجی">
      {body}
    </Dialog>
  ) : (
    <Modal open onClose={() => onClose()} title="پرداخت">
      {body}
    </Modal>
  );
}

describe.each<Kind>(['editor Dialog', 'dashboard Modal'])('%s focus handling', (kind) => {
  let cleanup: (() => Promise<void>) | null = null;
  afterEach(async () => {
    await cleanup?.();
    cleanup = null;
  });

  it('keeps focus where the user put it when the parent re-renders with a new onClose', async () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const first = vi.fn();
    const view = await render(<Host kind={kind} tick={1} onClose={first} />);
    cleanup = async () => {
      await view.unmount();
      opener.remove();
    };
    await wait(50);
    // Initial autofocus moved focus into the dialog.
    expect(document.activeElement).not.toBe(opener);

    const cancel = byTestId('cancel-render');
    cancel.focus();
    const overflow = document.body.style.overflow;
    for (let tick = 2; tick < 5; tick++) {
      await view.rerender(<Host kind={kind} tick={tick} onClose={vi.fn()} />);
      await wait(50);
      expect(document.activeElement).toBe(cancel);
    }
    expect(document.body.style.overflow).toBe(overflow);

    // Escape still reaches the latest onClose.
    const latest = vi.fn();
    await view.rerender(<Host kind={kind} tick={9} onClose={latest} />);
    await act(async () => void keydown(cancel, { key: 'Escape' }));
    expect(latest).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();

    // Closing restores focus to the opener.
    await view.unmount();
    expect(document.activeElement).toBe(opener);
    cleanup = async () => opener.remove();
  });
});
