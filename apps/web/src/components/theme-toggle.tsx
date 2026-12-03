'use client';

import { useEffect, useState } from 'react';
import { applyTheme, readTheme, type ThemePreference } from '@/lib/theme';

const LABELS: Record<ThemePreference, string> = { system: 'خودکار', light: 'روشن', dark: 'تیره' };
const ORDER: ThemePreference[] = ['system', 'light', 'dark'];

/** Cycles system → light → dark. */
export function ThemeToggle() {
  const [pref, setPref] = useState<ThemePreference>('system');
  useEffect(() => setPref(readTheme()), []);
  const next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length] ?? 'system';
  return (
    <button
      type="button"
      onClick={() => {
        applyTheme(next);
        setPref(next);
      }}
      className="rounded-[var(--radius-control)] border border-border px-3 py-1.5 text-sm hover:bg-surface-muted"
      aria-label={`تغییر پوسته به ${LABELS[next]}`}
    >
      پوسته: {LABELS[pref]}
    </button>
  );
}
