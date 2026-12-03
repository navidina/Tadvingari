import { FRAME } from './constants';

export type TimelineCommand =
  | { type: 'play-pause' }
  | { type: 'split' }
  | { type: 'delete'; ripple: boolean }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'nudge'; delta: number }
  | { type: 'duplicate' }
  | { type: 'select-all' }
  | { type: 'deselect' }
  | { type: 'zoom'; direction: 'in' | 'out' | 'fit' }
  | { type: 'seek-edge'; edge: 'start' | 'end' };

/** The subset of KeyboardEvent used for shortcut resolution (testable without a DOM). */
export interface KeyInput {
  key: string;
  code: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

/**
 * Map a key press to a timeline command. Letter shortcuts use `code` (physical key) so they work
 * with the Persian keyboard layout too (S → «س» on the Persian layout still splits).
 * Arrow keys nudge in timeline time: → later, ← earlier (the track area is LTR even in the RTL UI);
 * Shift = 1 second, otherwise one frame.
 */
export function resolveShortcut(e: KeyInput): TimelineCommand | null {
  const mod = Boolean(e.ctrlKey || e.metaKey);
  if (e.altKey) return null;
  if (mod) {
    switch (e.code) {
      case 'KeyZ':
        return e.shiftKey ? { type: 'redo' } : { type: 'undo' };
      case 'KeyY':
        return { type: 'redo' };
      case 'KeyD':
        return { type: 'duplicate' };
      case 'KeyA':
        return { type: 'select-all' };
      default:
        return null;
    }
  }
  switch (e.code) {
    case 'Space':
      return { type: 'play-pause' };
    case 'KeyS':
      return e.shiftKey ? null : { type: 'split' };
    case 'Delete':
    case 'Backspace':
      return { type: 'delete', ripple: Boolean(e.shiftKey) };
    case 'ArrowLeft':
      return { type: 'nudge', delta: -(e.shiftKey ? 1 : FRAME) };
    case 'ArrowRight':
      return { type: 'nudge', delta: e.shiftKey ? 1 : FRAME };
    case 'Escape':
      return { type: 'deselect' };
    case 'Equal':
    case 'NumpadAdd':
      return { type: 'zoom', direction: 'in' };
    case 'Minus':
    case 'NumpadSubtract':
      return { type: 'zoom', direction: 'out' };
    case 'Backslash':
      return { type: 'zoom', direction: 'fit' };
    case 'Home':
      return { type: 'seek-edge', edge: 'start' };
    case 'End':
      return { type: 'seek-edge', edge: 'end' };
    default:
      return null;
  }
}

/** True when focus is in a text field, where timeline shortcuts must not fire. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof (target as { closest?: unknown }).closest !== 'function') return false;
  const el = target as Element;
  if (el.closest('[contenteditable="true"], textarea, select')) return true;
  const input = el.closest('input');
  if (!input) return false;
  const type = (input.getAttribute('type') ?? 'text').toLowerCase();
  // Range inputs keep their own arrow-key handling.
  return !['checkbox', 'radio', 'button', 'color', 'submit', 'reset'].includes(type);
}

export const MODAL_DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"]';

/**
 * True when a modal dialog is open — the event comes from inside one, or one is in the document
 * (focus may have fallen back to <body>). The page behind a modal is inert, so global editing
 * shortcuts (Delete, S, Ctrl+Z, …) must not change the document there.
 */
export function isBehindModal(target: EventTarget | null): boolean {
  const el = target as (Element & { ownerDocument?: Document | null }) | null;
  if (el && typeof el.closest === 'function' && el.closest(MODAL_DIALOG_SELECTOR)) return true;
  const doc: Pick<Document, 'querySelector'> | null =
    el?.ownerDocument ?? (target && typeof (target as Document).querySelector === 'function' ? (target as Document) : typeof document !== 'undefined' ? document : null);
  return !!doc?.querySelector(MODAL_DIALOG_SELECTOR);
}

/** Persian labels for the shortcut help panel. */
export const SHORTCUT_HELP_FA: { keys: string; labelFa: string }[] = [
  { keys: 'Space', labelFa: 'پخش / توقف' },
  { keys: 'S', labelFa: 'برش در محل نشانگر' },
  { keys: 'Delete', labelFa: 'حذف کلیپ' },
  { keys: 'Shift + Delete', labelFa: 'حذف و بستن فاصله' },
  { keys: 'Ctrl + Z', labelFa: 'واگرد' },
  { keys: 'Ctrl + Y', labelFa: 'ازنو' },
  { keys: 'Ctrl + D', labelFa: 'تکثیر' },
  { keys: 'Ctrl + A', labelFa: 'انتخاب همه' },
  { keys: '← / →', labelFa: 'جابه‌جایی یک فریم (با Shift یک ثانیه)' },
  { keys: '+ / −', labelFa: 'بزرگ‌نمایی / کوچک‌نمایی' },
  { keys: '\\', labelFa: 'جا شدن کل پروژه' },
];
