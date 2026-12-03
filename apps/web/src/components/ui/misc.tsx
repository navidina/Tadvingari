'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { IconCheck, IconCopy } from './icons';
import { Button } from './primitives';

/** Copy text to the clipboard with a short "copied" state (falls back to a hidden textarea). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path (insecure origin, permissions)
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({ text, label = 'کپی', className, size = 'sm', variant = 'outline' }: { text: string; label?: string; className?: string; size?: 'sm' | 'md'; variant?: 'outline' | 'secondary' | 'primary' }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      onClick={async () => {
        if (await copyText(text)) {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        }
      }}
      aria-live="polite"
    >
      {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
      {copied ? 'کپی شد' : label}
    </Button>
  );
}

/** Read-only value with a copy button (codes, links, API keys). */
export function CopyField({ value, label, mono = true, testId }: { value: string; label?: string; mono?: boolean; testId?: string }) {
  return (
    <div className="flex items-stretch gap-2">
      <div
        data-testid={testId}
        dir="ltr"
        className={cn('flex min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap rounded-[var(--radius-control)] border border-dashed border-brand-300 bg-brand-50/60 px-3 py-2 text-sm dark:border-brand-800 dark:bg-brand-950/40', mono && 'font-mono')}
      >
        {value}
      </div>
      <CopyButton text={value} label={label} />
    </div>
  );
}

/** Brand mark: a play-glyph inside a rounded square + the Persian wordmark. */
export function Logo({ className, compact = false, href = '/' }: { className?: string; compact?: boolean; href?: string | null }) {
  const mark = (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span className="relative grid size-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 via-brand-600 to-brand-800 shadow-[0_6px_16px_-6px_rgb(101_34_242/0.7)]">
        <svg viewBox="0 0 24 24" className="size-5 text-white" aria-hidden="true">
          <path d="M9 7.2v9.6c0 .6.7 1 1.2.6l7-4.8a.7.7 0 0 0 0-1.2l-7-4.8c-.5-.4-1.2 0-1.2.6Z" fill="currentColor" />
        </svg>
        <span className="absolute -bottom-0.5 -start-0.5 size-3 rounded-full border-2 border-surface bg-accent-400" />
      </span>
      {compact ? null : <span className="text-xl font-black tracking-tight">تدوین‌گر</span>}
    </span>
  );
  if (href === null) return mark;
  return (
    <Link href={href} aria-label="تدوین‌گر — صفحهٔ اصلی" className="rounded-xl">
      {mark}
    </Link>
  );
}

/** Responsive table wrapper: horizontal scroll on phones without page overflow. */
export function TableWrap({ children, className }: { children: ReactNode; className?: string }) {
  // `relative` keeps absolutely positioned descendants (e.g. sr-only header labels) inside the scroller.
  return <div className={cn('relative -mx-5 overflow-x-auto px-5', className)}>{children}</div>;
}

export const thClass = 'whitespace-nowrap border-b border-border px-3 py-2.5 text-start text-xs font-bold text-fg-muted';
export const tdClass = 'whitespace-nowrap border-b border-border/70 px-3 py-3 text-sm';
