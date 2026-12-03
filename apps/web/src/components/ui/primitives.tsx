'use client';

/*
 * Design-system primitives for the public site, account, billing, team and admin UI.
 * RTL-first (logical properties: ps/pe/ms/me/start/end), semantic colour tokens from globals.css,
 * light + dark. Touch targets ≥ 40 px.
 */
import Link from 'next/link';
import {
  forwardRef,
  useId,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from '@/lib/cn';
import { toPersianDigits } from '@tadvingari/shared';

// ------------------------------------------------------------------------------------ Button

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent' | 'outline';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-fg shadow-[0_6px_20px_-8px_rgb(101_34_242/0.65)] hover:bg-brand-700 active:bg-brand-800',
  accent: 'bg-accent-400 text-[#3b1d04] shadow-[0_6px_20px_-8px_rgb(245_137_11/0.7)] hover:bg-accent-300',
  secondary: 'bg-surface-muted text-fg hover:bg-brand-100/70 dark:hover:bg-brand-900/40',
  outline: 'border border-border bg-surface text-fg hover:border-brand-300 hover:bg-surface-muted',
  ghost: 'text-fg-muted hover:bg-surface-muted hover:text-fg',
  // Fixed red-600, not the --danger token: in dark mode --danger is a light red for text on dark
  // surfaces, which leaves white button text at 2.8:1.
  danger: 'bg-red-600 text-white hover:bg-red-700',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-9 gap-1.5 px-3 text-sm',
  md: 'h-11 gap-2 px-4 text-[0.95rem]',
  lg: 'h-13 gap-2 px-6 text-base',
  icon: 'size-10 justify-center p-0',
};

export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', className?: string): string {
  return cn(
    'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-[var(--radius-control)] font-bold transition',
    'disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    VARIANTS[variant],
    SIZES[size],
    className,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, className, children, disabled, type, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass(variant, size, className)}
      {...rest}
    >
      {loading ? <Spinner className="size-4" /> : null}
      {children}
    </button>
  );
});

export function LinkButton({
  href,
  variant = 'primary',
  size = 'md',
  className,
  children,
  ...rest
}: { href: string; variant?: ButtonVariant; size?: ButtonSize } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return (
    <Link href={href} className={buttonClass(variant, size, className)} {...rest}>
      {children}
    </Link>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="در حال بارگذاری"
      className={cn('inline-block size-5 animate-spin rounded-full border-2 border-current border-e-transparent align-middle', className)}
    />
  );
}

// ------------------------------------------------------------------------------------ Card

export function Card({ children, className, as: As = 'section', ...rest }: { children: ReactNode; className?: string; as?: 'section' | 'div' | 'article' | 'li'; id?: string; 'aria-labelledby'?: string } & Record<`data-${string}`, string>) {
  return (
    <As className={cn('rounded-[var(--radius-card)] border border-border bg-surface shadow-[var(--shadow-card)]', className)} {...rest}>
      {children}
    </As>
  );
}

export function CardHeader({ title, description, actions, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h2 className="text-base font-bold leading-7">{title}</h2>
        {description ? <p className="mt-0.5 text-sm leading-6 text-fg-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? <div className="mb-1 text-sm font-medium text-brand-600 dark:text-brand-300">{eyebrow}</div> : null}
        <h1 className="text-2xl font-black leading-tight md:text-[1.75rem]">{title}</h1>
        {description ? <p className="mt-1.5 max-w-2xl leading-7 text-fg-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

// ------------------------------------------------------------------------------------ Badge

export type BadgeTone = 'neutral' | 'brand' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-surface-muted text-fg-muted',
  brand: 'bg-brand-100 text-brand-800 dark:bg-brand-900/50 dark:text-brand-200',
  accent: 'bg-accent-100 text-accent-800 dark:bg-accent-900/40 dark:text-accent-200',
  success: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  warning: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  danger: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
  info: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold leading-5', BADGE_TONES[tone], className)}>{children}</span>;
}

// ------------------------------------------------------------------------------------ Form

export const inputClass =
  'block w-full rounded-[var(--radius-control)] border border-border bg-surface px-3.5 py-2.5 text-[0.95rem] text-fg placeholder:text-fg-muted/70 transition focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-500/15 disabled:opacity-60 aria-[invalid=true]:border-danger aria-[invalid=true]:ring-danger/15';

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
  className,
  optional,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
  optional?: boolean;
}) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-sm font-bold">
        {label}
        {optional ? <span className="ms-1 text-xs font-normal text-fg-muted">(اختیاری)</span> : null}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs leading-5 text-fg-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input({ className, invalid, ...rest }, ref) {
  return <input ref={ref} aria-invalid={invalid || undefined} className={cn(inputClass, className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea({ className, invalid, ...rest }, ref) {
  return <textarea ref={ref} aria-invalid={invalid || undefined} className={cn(inputClass, 'min-h-24 leading-7', className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={cn(inputClass, 'appearance-none bg-[length:1rem] bg-[left_0.75rem_center] bg-no-repeat pe-3.5 ps-9', className)} style={{ backgroundImage: SELECT_CHEVRON }} {...rest}>
      {children}
    </select>
  );
});

const SELECT_CHEVRON =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23857fa0' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")";

export function Switch({ checked, onChange, label, disabled, description }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean; description?: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-sm font-bold">
          {label}
        </label>
        {description ? <p className="text-xs leading-5 text-fg-muted">{description}</p> : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn('relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-50', checked ? 'bg-primary' : 'bg-border')}
      >
        <span className={cn('absolute top-0.5 size-5 rounded-full bg-white shadow transition-[inset-inline-start]', checked ? 'start-[1.375rem]' : 'start-0.5')} />
      </button>
    </div>
  );
}

// ------------------------------------------------------------------------------------ Feedback

export function Alert({ tone = 'info', title, children, className, action }: { tone?: 'info' | 'success' | 'warning' | 'danger'; title?: ReactNode; children?: ReactNode; className?: string; action?: ReactNode }) {
  const tones = {
    info: 'border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-100',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-100',
    warning: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100',
    danger: 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-100',
  } as const;
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cn('flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border px-4 py-3 text-sm leading-6', tones[tone], className)}>
      <div className="min-w-0">
        {title ? <div className="font-bold">{title}</div> : null}
        {children ? <div className={title ? 'opacity-90' : undefined}>{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-[var(--radius-control)] bg-surface-muted', className)} />;
}

export function EmptyState({ icon, title, body, action, className }: { icon?: ReactNode; title: ReactNode; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 px-6 py-12 text-center', className)}>
      {icon ? <div className="grid size-14 place-items-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-300">{icon}</div> : null}
      <h3 className="text-base font-bold">{title}</h3>
      {body ? <p className="max-w-sm text-sm leading-6 text-fg-muted">{body}</p> : null}
      {action}
    </div>
  );
}

/** Horizontal usage meter (render minutes, tokens, seats). */
export function Meter({ value, max, label, detail, tone = 'brand', className }: { value: number; max: number; label: ReactNode; detail?: ReactNode; tone?: 'brand' | 'accent' | 'success'; className?: string }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const danger = pct >= 90;
  const bar = danger ? 'bg-danger' : tone === 'accent' ? 'bg-accent-400' : tone === 'success' ? 'bg-success' : 'bg-gradient-to-l from-brand-500 to-brand-700';
  return (
    <div className={className}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
        <span className="font-bold">{label}</span>
        {detail ? <span className="text-fg-muted">{detail}</span> : null}
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-surface-muted" role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
        <div className={cn('h-full rounded-full transition-[width] duration-500', bar)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function StatCard({ label, value, hint, icon, tone = 'brand', className, trend }: { label: ReactNode; value: ReactNode; hint?: ReactNode; icon?: ReactNode; tone?: 'brand' | 'accent' | 'success' | 'neutral'; className?: string; trend?: ReactNode }) {
  const iconTone = {
    brand: 'bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-300',
    accent: 'bg-accent-50 text-accent-600 dark:bg-accent-900/30 dark:text-accent-300',
    success: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300',
    neutral: 'bg-surface-muted text-fg-muted',
  }[tone];
  return (
    <Card className={cn('flex flex-col gap-3 p-5', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-fg-muted">{label}</span>
        {icon ? <span className={cn('grid size-9 place-items-center rounded-xl', iconTone)}>{icon}</span> : null}
      </div>
      <div className="text-2xl font-black leading-none tracking-tight">{value}</div>
      {hint || trend ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
          {trend}
          {hint}
        </div>
      ) : null}
    </Card>
  );
}

// ------------------------------------------------------------------------------------ Tabs

export function Tabs<T extends string>({ value, onChange, options, className, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number }[]; className?: string; label: string }) {
  return (
    <div role="tablist" aria-label={label} className={cn('inline-flex max-w-full gap-1 overflow-x-auto rounded-[var(--radius-control)] bg-surface-muted p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[0.6rem] px-3.5 text-sm font-bold transition',
            o.value === value ? 'bg-surface text-fg shadow-sm' : 'text-fg-muted hover:text-fg',
          )}
        >
          {o.label}
          {o.count !== undefined ? <span className="rounded-full bg-brand-100 px-1.5 text-[0.7rem] text-brand-700 dark:bg-brand-900/60 dark:text-brand-200">{toPersianDigits(o.count)}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Pill filter chip (template categories, occasions). */
export function Chip({ active, onClick, children, className }: { active?: boolean; onClick?: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition',
        active ? 'border-brand-500 bg-brand-600 text-white shadow-sm' : 'border-border bg-surface text-fg-muted hover:border-brand-300 hover:text-fg',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Small key/value row used in summaries. */
export function KeyValue({ label, value, className }: { label: ReactNode; value: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-center justify-between gap-3 py-2 text-sm', className)}>
      <span className="text-fg-muted">{label}</span>
      <span className="font-bold">{value}</span>
    </div>
  );
}
