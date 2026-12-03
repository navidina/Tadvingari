/*
 * Minimal DOM for component tests (vitest runs in `node`): linkedom globals, focus tracking
 * (`document.activeElement`), a React root and keyboard events. Import this module FIRST in a
 * test file, before React DOM or any component, so React sees a browser environment.
 */
import { parseHTML } from 'linkedom';
import { act, type ReactElement } from 'react';

const { window, document } = parseHTML('<!doctype html><html><head></head><body></body></html>');

let active: Element | null = null;
Object.defineProperty(document, 'activeElement', {
  configurable: true,
  get: () => (active && active.isConnected ? active : document.body),
});
const proto = window.HTMLElement.prototype as unknown as { focus(): void; blur(): void };
proto.focus = function focus(this: Element) {
  active = this;
};
proto.blur = function blur(this: Element) {
  if (active === this) active = null;
};

/** In-memory Web Storage (linkedom has none). */
export class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(i: number): string | null {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string): string | null {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, String(v));
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
  clear(): void {
    this.map.clear();
  }
}
export const localStorage = new MemoryStorage();
Object.defineProperty(window, 'localStorage', { configurable: true, value: localStorage });

const g = globalThis as Record<string, unknown>;
Object.assign(g, {
  window,
  document,
  HTMLElement: window.HTMLElement,
  HTMLIFrameElement: window.HTMLIFrameElement,
  Element: window.Element,
  Node: window.Node,
  IS_REACT_ACT_ENVIRONMENT: true,
});
g.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};
g.requestAnimationFrame ??= (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 16);
g.cancelAnimationFrame ??= (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
(window as unknown as Record<string, unknown>).requestAnimationFrame ??= g.requestAnimationFrame;
(window as unknown as Record<string, unknown>).cancelAnimationFrame ??= g.cancelAnimationFrame;

export { act, document, window };

export interface Rendered {
  container: HTMLElement;
  rerender(el: ReactElement): Promise<void>;
  unmount(): Promise<void>;
}

/** Render into a fresh container attached to `document.body`. */
export async function render(el: ReactElement): Promise<Rendered> {
  const { createRoot } = await import('react-dom/client');
  const container = document.createElement('div') as unknown as HTMLElement;
  document.body.appendChild(container as unknown as Node);
  const root = createRoot(container);
  await act(async () => root.render(el));
  return {
    container,
    rerender: (next) => act(async () => root.render(next)),
    async unmount() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

/** Wait (real timers) and flush React work scheduled meanwhile. */
export function wait(ms: number): Promise<void> {
  return act(() => new Promise<void>((r) => setTimeout(r, ms)));
}

/** Dispatch a bubbling, cancelable keydown on `target`; returns the event (check `defaultPrevented`). */
export function keydown(target: EventTarget, init: { key: string; code?: string; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean }): Event {
  const e = new (window as unknown as { Event: typeof Event }).Event('keydown', { bubbles: true, cancelable: true });
  Object.assign(e, { code: init.code ?? init.key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, ...init });
  target.dispatchEvent(e);
  return e;
}

export function byTestId<T extends Element = HTMLElement>(id: string): T {
  const el = document.querySelector(`[data-testid="${id}"]`);
  if (!el) throw new Error(`no element with data-testid=${id}`);
  return el as unknown as T;
}
