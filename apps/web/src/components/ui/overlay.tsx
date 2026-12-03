'use client';

/* Modal dialog (bottom sheet on phones), confirm helper and toasts. */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/cn';
import { IconAlert, IconCheck, IconClose, IconInfo } from './icons';
import { Button } from './primitives';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  testId,
  dismissible = true,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  testId?: string;
  dismissible?: boolean;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  // Callers pass inline closures; keep the latest in a ref so a parent re-render does not re-run
  // the open effect (which restores focus to the opener and then refocuses the first button).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissible) {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panel.current) return;
      const items = panel.current.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    const t = window.setTimeout(() => (panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current?.querySelector<HTMLElement>(FOCUSABLE))?.focus(), 20);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [open, dismissible]);

  if (!open || !mounted) return null;
  const width = { sm: 'sm:max-w-sm', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl' }[size];
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" dir="rtl">
      <div className="absolute inset-0 bg-[#0e0c18]/55 backdrop-blur-[3px]" onClick={dismissible ? onClose : undefined} aria-hidden="true" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={testId}
        className={cn('relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[1.5rem] border border-border bg-surface shadow-2xl sm:rounded-[var(--radius-card)]', width)}
      >
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
          <div>
            <h2 id={titleId} className="text-lg font-black">
              {title}
            </h2>
            {description ? <p className="mt-1 text-sm leading-6 text-fg-muted">{description}</p> : null}
          </div>
          {dismissible ? (
            <Button variant="ghost" size="icon" className="-me-2 -mt-1 size-9" onClick={onClose} aria-label="بستن">
              <IconClose size={18} />
            </Button>
          ) : null}
        </div>
        {children ? <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div> : null}
        {footer ? <div className="flex flex-wrap-reverse items-center justify-end gap-2 border-t border-border bg-surface-muted/40 px-5 py-3">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

// ------------------------------------------------------------------------------------ Confirm

interface ConfirmOptions {
  title: ReactNode;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface ConfirmState extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

// ------------------------------------------------------------------------------------ Toasts

export type ToastTone = 'info' | 'success' | 'error';

interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

export interface FeedbackApi {
  toast(message: string, tone?: ToastTone): void;
  /** Resolves true when the user confirms. */
  confirm(options: ConfirmOptions): Promise<boolean>;
}

const FeedbackContext = createContext<FeedbackApi | null>(null);

/** Toasts + confirm dialog for a subtree (mounted by the dashboard and auth layouts). */
export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const seq = useRef(0);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      const id = ++seq.current;
      setToasts((t) => [...t.slice(-2), { id, tone, message }]);
      window.setTimeout(() => dismiss(id), tone === 'error' ? 7000 : 4200);
    },
    [dismiss],
  );
  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>((resolve) => setConfirmState({ ...options, resolve })), []);
  const api = useMemo<FeedbackApi>(() => ({ toast, confirm }), [toast, confirm]);

  const close = (ok: boolean) => {
    confirmState?.resolve(ok);
    setConfirmState(null);
  };

  return (
    <FeedbackContext.Provider value={api}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className={cn(
              'pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-2xl border px-4 py-3 text-sm leading-6 shadow-xl backdrop-blur',
              t.tone === 'success' && 'border-emerald-300/50 bg-emerald-600 text-white',
              t.tone === 'error' && 'border-red-300/50 bg-red-600 text-white',
              t.tone === 'info' && 'border-border bg-surface/95 text-fg',
            )}
          >
            <span className="mt-0.5 shrink-0">{t.tone === 'success' ? <IconCheck size={18} /> : t.tone === 'error' ? <IconAlert size={18} /> : <IconInfo size={18} />}</span>
            <span className="min-w-0 flex-1">{t.message}</span>
            <button type="button" onClick={() => dismiss(t.id)} className="shrink-0 opacity-80 hover:opacity-100" aria-label="بستن پیام">
              <IconClose size={16} />
            </button>
          </div>
        ))}
      </div>
      <Modal
        open={confirmState !== null}
        onClose={() => close(false)}
        title={confirmState?.title ?? ''}
        size="sm"
        testId="confirm-dialog"
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>
              {confirmState?.cancelLabel ?? 'انصراف'}
            </Button>
            <Button variant={confirmState?.danger ? 'danger' : 'primary'} onClick={() => close(true)} data-autofocus>
              {confirmState?.confirmLabel ?? 'تأیید'}
            </Button>
          </>
        }
      >
        {confirmState?.body ? <div className="text-sm leading-7 text-fg-muted">{confirmState.body}</div> : null}
      </Modal>
    </FeedbackContext.Provider>
  );
}

const fallback: FeedbackApi = {
  toast: (message) => {
    if (typeof window !== 'undefined') window.alert(message);
  },
  confirm: async (o) => (typeof window !== 'undefined' ? window.confirm(typeof o.title === 'string' ? o.title : 'ادامه می‌دهید؟') : false),
};

export function useFeedback(): FeedbackApi {
  return useContext(FeedbackContext) ?? fallback;
}
