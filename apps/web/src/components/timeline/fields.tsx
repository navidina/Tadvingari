'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { toEnglishDigits, toPersianDigits } from '@tadvingari/shared';
import { cn } from '@/lib/cn';

/** Parse a user-typed number that may contain Persian/Arabic digits and the Persian decimal separator. */
export function parseLocalizedNumber(raw: string): number | null {
  const normalized = toEnglishDigits(raw).replace(/[٫,]/g, '.').replace(/[^\d.+-]/g, '');
  if (normalized === '' || normalized === '-' || normalized === '.') return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

/** Format for display with Persian digits and decimal separator (trailing zeros trimmed). */
export function formatLocalizedNumber(value: number, decimals = 2): string {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return toPersianDigits(String(rounded)).replace('.', '٫');
}

export interface NumberFieldProps {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  suffix?: string;
  disabled?: boolean;
  testId?: string;
}

/**
 * Text input showing Persian digits; accepts Persian or ASCII digits. Commits on Enter/blur;
 * ArrowUp/ArrowDown step (Shift ×10). Escape restores the current value.
 */
export function NumberField({ label, value, onCommit, min = -Infinity, max = Infinity, step = 0.1, decimals = 2, suffix, disabled, testId }: NumberFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  useEffect(() => setDraft(null), [value]);
  const clampValue = (n: number) => Math.min(max, Math.max(min, n));
  const commit = (raw: string) => {
    const n = parseLocalizedNumber(raw);
    setDraft(null);
    if (n === null) return;
    const next = clampValue(n);
    if (Math.abs(next - value) > 1e-9) onCommit(next);
  };
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-fg-muted">
        {label}
      </label>
      <div className="flex items-center rounded-lg border border-border bg-surface focus-within:ring-2 focus-within:ring-ring">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          dir="ltr"
          data-testid={testId}
          disabled={disabled}
          value={draft ?? formatLocalizedNumber(value, decimals)}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => commit(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit(e.currentTarget.value);
            else if (e.key === 'Escape') setDraft(null);
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
              const next = clampValue(Math.round((value + delta) * 1e6) / 1e6);
              if (next !== value) onCommit(next);
            }
          }}
          className="h-8 w-full min-w-0 bg-transparent px-2 text-sm tabular-nums outline-none disabled:opacity-50"
        />
        {suffix ? <span className="shrink-0 ps-1 pe-2 text-xs text-fg-muted">{suffix}</span> : null}
      </div>
    </div>
  );
}

export interface SliderFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  /** Display transform for the readout, e.g. v → `${v*100}٪`. */
  format: (value: number) => string;
  disabled?: boolean;
  testId?: string;
}

/** Range slider with a Persian readout (LTR track so min is on the left like the timeline). */
export function SliderField({ label, value, min, max, step, onChange, format, disabled, testId }: SliderFieldProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-xs">
        <label htmlFor={id} className="text-fg-muted">
          {label}
        </label>
        <span className="font-medium tabular-nums">{format(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        dir="ltr"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        data-testid={testId}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[var(--primary)]"
      />
    </div>
  );
}

export function SelectField<V extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  testId,
}: {
  label: string;
  value: V;
  options: readonly { value: V; label: string }[];
  onChange: (value: V) => void;
  disabled?: boolean;
  testId?: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-fg-muted">
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value as V)}
        className="h-8 rounded-lg border border-border bg-surface px-2 text-sm disabled:opacity-50"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ColorField({ label, value, onChange, disabled, testId }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; testId?: string }) {
  const id = useId();
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff';
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-fg-muted">
        {label}
      </label>
      <div className="flex h-8 items-center gap-2 rounded-lg border border-border bg-surface px-1.5">
        <input id={id} type="color" value={hex} disabled={disabled} data-testid={testId} onChange={(e) => onChange(e.target.value)} className="h-6 w-8 cursor-pointer rounded border-0 bg-transparent p-0" />
        <span dir="ltr" className="text-xs uppercase text-fg-muted">
          {hex}
        </span>
      </div>
    </div>
  );
}

export function CheckboxField({ label, checked, onChange, disabled, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; testId?: string }) {
  return (
    <label className={cn('flex items-center gap-2 text-sm', disabled && 'opacity-50')}>
      <input type="checkbox" checked={checked} disabled={disabled} data-testid={testId} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-[var(--primary)]" />
      {label}
    </label>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b border-border pb-4 last:border-b-0">
      <h3 className="text-xs font-bold tracking-wide text-fg-muted">{title}</h3>
      {children}
    </section>
  );
}
