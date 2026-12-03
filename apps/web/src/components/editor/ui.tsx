'use client';

/*
 * Small UI primitives of the editor (buttons, dialog, toasts, progress, segmented control).
 * Persian/RTL first: logical properties (ms/me/ps/pe), Persian digits for numbers.
 */
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { formatTokens, toPersianDigits } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import { IconAlert, IconCheck, IconClose, IconCoin } from './icons';

// ---------------------------------------------------------------- Button

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
type Size = 'sm' | 'md' | 'lg' | 'icon' | 'icon-sm';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primary text-primary-fg hover:bg-brand-700 shadow-sm disabled:bg-brand-300 dark:disabled:bg-brand-900',
  secondary: 'border border-border bg-surface text-fg hover:bg-surface-muted',
  ghost: 'text-fg hover:bg-surface-muted',
  // Fixed red-600, not the --danger token: in dark mode --danger is a light red for text on dark
  // surfaces, which leaves white button text at 2.8:1.
  danger: 'bg-red-600 text-white hover:bg-red-700',
  accent: 'bg-accent-500 text-white hover:bg-accent-600 shadow-sm',
};
const SIZES: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-6 text-base gap-2',
  icon: 'h-10 w-10 justify-center',
  'icon-sm': 'h-8 w-8 justify-center',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'secondary', size = 'md', loading = false, className, children, disabled, type, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex shrink-0 items-center rounded-[var(--radius-control)] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner className="size-4" /> : null}
      {children}
    </button>
  );
});

export function Spinner({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('inline-block size-5 animate-spin rounded-full border-2 border-current border-e-transparent', className)} />;
}

// ---------------------------------------------------------------- Progress

export function ProgressBar({ value, label, className, tone = 'primary' }: { value: number; label?: string; className?: string; tone?: 'primary' | 'accent' | 'success' }) {
  const pct = Math.max(0, Math.min(100, value));
  const bar = tone === 'accent' ? 'bg-accent-500' : tone === 'success' ? 'bg-success' : 'bg-primary';
  return (
    <div className={cn('w-full', className)}>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        aria-label={label}
        className="h-2 w-full overflow-hidden rounded-full bg-surface-muted"
      >
        <div className={cn('h-full rounded-full transition-[width] duration-300 ease-out', bar)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function percentFa(value: number): string {
  return `${toPersianDigits(Math.round(Math.max(0, Math.min(100, value))))}٪`;
}

// ---------------------------------------------------------------- Token badge

export function TokenCost({ tokens, className, free }: { tokens: number; className?: string; free?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full bg-accent-100 px-2 py-0.5 text-xs font-semibold text-accent-800 dark:bg-accent-900/40 dark:text-accent-200', className)}>
      <IconCoin size={14} />
      {free || tokens === 0 ? 'رایگان' : formatTokens(tokens)}
    </span>
  );
}

// ---------------------------------------------------------------- Segmented control

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  title?: string;
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className,
  size = 'md',
  disabled,
}: {
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (v: T) => void;
  ariaLabel: string;
  className?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn('inline-flex rounded-[var(--radius-control)] bg-surface-muted p-1', className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={o.title}
            disabled={disabled}
            onClick={() => !active && onChange(o.value)}
            className={cn(
              'rounded-[calc(var(--radius-control)-4px)] font-medium transition-colors disabled:opacity-60',
              size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm',
              active ? 'bg-surface text-fg shadow-sm' : 'text-fg-muted hover:text-fg',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- Switch

export function Switch({ checked, onChange, label, disabled, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; id?: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50',
        checked ? 'bg-primary' : 'bg-border',
      )}
    >
      <span className={cn('absolute size-5 rounded-full bg-white shadow transition-[inset-inline-start]', checked ? 'start-[22px]' : 'start-0.5')} />
    </button>
  );
}

// ---------------------------------------------------------------- Dialog

export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  className,
  testId,
  dismissible = true,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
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
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissible) {
        e.stopPropagation();
        onCloseRef.current();
      }
      if (e.key === 'Tab' && panel.current) {
        const items = panel.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])');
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
      }
    };
    document.addEventListener('keydown', onKey, true);
    const t = setTimeout(() => panel.current?.querySelector<HTMLElement>('[data-autofocus], button, input')?.focus(), 30);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey, true);
      prev?.focus?.();
    };
  }, [open, dismissible]);
  if (!open || !mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" dir="rtl">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={dismissible ? onClose : undefined} aria-hidden="true" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={testId}
        className={cn(
          'relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[1.25rem] border border-border bg-surface shadow-2xl sm:max-w-lg sm:rounded-[var(--radius-card)]',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 id={titleId} className="text-base font-bold">
            {title}
          </h2>
          {dismissible ? (
            <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="بستن">
              <IconClose size={18} />
            </Button>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-5 py-3">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------- Toasts

type ToastKind = 'info' | 'success' | 'error';
interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  action?: { label: string; href?: string; onClick?: () => void };
}

interface ToastApi {
  show(message: string, kind?: ToastKind, action?: Toast['action']): void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const show = useCallback(
    (message: string, kind: ToastKind = 'info', action?: Toast['action']) => {
      const id = ++seq.current;
      setToasts((t) => [...t.slice(-3), { id, kind, message, ...(action ? { action } : {}) }]);
      setTimeout(() => dismiss(id), kind === 'error' ? 7000 : 4000);
    },
    [dismiss],
  );
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-6">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              'pointer-events-auto flex max-w-md items-center gap-3 rounded-xl px-4 py-3 text-sm shadow-lg',
              t.kind === 'error' ? 'bg-danger text-white' : t.kind === 'success' ? 'bg-fg text-bg' : 'bg-fg text-bg',
            )}
          >
            {t.kind === 'error' ? <IconAlert size={18} /> : t.kind === 'success' ? <IconCheck size={18} /> : null}
            <span className="leading-6">{t.message}</span>
            {t.action ? (
              t.action.href ? (
                <a href={t.action.href} className="ms-auto shrink-0 rounded-md bg-white/20 px-2 py-1 font-semibold">
                  {t.action.label}
                </a>
              ) : (
                <button type="button" onClick={t.action.onClick} className="ms-auto shrink-0 rounded-md bg-white/20 px-2 py-1 font-semibold">
                  {t.action.label}
                </button>
              )
            ) : null}
            <button type="button" onClick={() => dismiss(t.id)} aria-label="بستن" className="shrink-0 opacity-70 hover:opacity-100">
              <IconClose size={16} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

// ---------------------------------------------------------------- Layout helpers

export function PanelSection({ title, actions, children, className, description }: { title: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; description?: ReactNode }) {
  return (
    <section className={cn('flex flex-col gap-3', className)}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold">{title}</h3>
        {actions}
      </div>
      {description ? <p className="-mt-1 text-xs leading-6 text-fg-muted">{description}</p> : null}
      {children}
    </section>
  );
}

export function Card({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <div data-testid={testId} className={cn('rounded-[var(--radius-card)] border border-border bg-surface p-4 shadow-[var(--shadow-card)]', className)}>
      {children}
    </div>
  );
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-[var(--radius-card)] border border-dashed border-border px-4 py-8 text-center">
      {icon ? <div className="text-fg-muted">{icon}</div> : null}
      <p className="text-sm font-semibold">{title}</p>
      {body ? <p className="max-w-xs text-xs leading-6 text-fg-muted">{body}</p> : null}
      {action}
    </div>
  );
}

export const inputClass =
  'h-10 w-full rounded-[var(--radius-control)] border border-border bg-surface px-3 text-sm outline-none transition placeholder:text-fg-muted/70 focus:border-primary focus:ring-2 focus:ring-ring/30 disabled:opacity-60';
