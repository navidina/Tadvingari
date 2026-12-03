'use client';

/*
 * Single-series weekly bar chart (north-star exports, WAU). One hue (brand), thin bars with
 * rounded data-ends on the baseline, recessive gridlines, per-bar hover/focus tooltip and a
 * visually-hidden table for screen readers. No legend: the card title names the series.
 */
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { faDate, faNum } from '../ui/format';
import { niceMax } from './chart-scale';

export { niceMax };

export interface BarDatum {
  key: string;
  label: string;
  value: number;
  detail?: string;
}


export function WeeklyBarChart({ data, unit, height = 180, caption }: { data: BarDatum[]; unit: string; height?: number; caption: string }) {
  const [active, setActive] = useState<string | null>(null);
  const top = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const ticks = [0, top / 2, top];
  const activeDatum = data.find((d) => d.key === active) ?? null;

  return (
    <figure className="relative">
      <div className="flex gap-2">
        <div className="flex shrink-0 flex-col justify-between pb-6 text-[0.7rem] text-fg-muted" style={{ height }} aria-hidden="true">
          {[...ticks].reverse().map((t) => (
            <span key={t}>{faNum(t, Number.isInteger(t) ? 0 : 1)}</span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col justify-between" style={{ height: height - 24 }} aria-hidden="true">
            {ticks.map((t) => (
              <span key={t} className="block border-t border-border/60" />
            ))}
          </div>
          <div className="relative flex items-end gap-[2px]" style={{ height: height - 24 }} onMouseLeave={() => setActive(null)}>
            {data.map((d) => {
              const pct = top > 0 ? (d.value / top) * 100 : 0;
              return (
                <button
                  key={d.key}
                  type="button"
                  className="group relative flex h-full min-w-0 flex-1 items-end justify-center focus:outline-none"
                  onMouseEnter={() => setActive(d.key)}
                  onFocus={() => setActive(d.key)}
                  onBlur={() => setActive(null)}
                  aria-label={`${d.label}: ${faNum(d.value)} ${unit}`}
                >
                  <span
                    className={cn('block w-full max-w-7 rounded-t-[4px] transition-colors', active === d.key ? 'bg-brand-700 dark:bg-brand-300' : 'bg-brand-500 dark:bg-brand-400')}
                    style={{ height: `${Math.max(pct, d.value > 0 ? 1.5 : 0)}%` }}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex gap-[2px] text-[0.65rem] text-fg-muted" aria-hidden="true">
            {data.map((d, i) => (
              <span key={d.key} className="min-w-0 flex-1 truncate text-center">
                {i % Math.max(1, Math.ceil(data.length / 6)) === 0 || i === data.length - 1 ? d.label : ''}
              </span>
            ))}
          </div>
          {activeDatum ? (
            <div role="status" className="pointer-events-none absolute left-1/2 top-0 z-10 -translate-x-1/2 rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-lg">
              <p className="font-bold">{activeDatum.label}</p>
              <p>
                <span className="text-base font-black">{faNum(activeDatum.value)}</span> {unit}
              </p>
              {activeDatum.detail ? <p className="text-fg-muted">{activeDatum.detail}</p> : null}
            </div>
          ) : null}
        </div>
      </div>
      {data.every((d) => d.value === 0) ? <p className="mt-2 text-center text-sm text-fg-muted">هنوز داده‌ای در این بازه ثبت نشده است.</p> : null}
      <figcaption className="sr-only">{caption}</figcaption>
      <table className="sr-only">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">هفته</th>
            <th scope="col">{unit}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.key}>
              <td>{d.label}</td>
              <td>{faNum(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** Short Jalali label for a week start (e.g. "۱۴۰۵/۰۹/۰۳" → "۰۹/۰۳"). */
export function weekLabel(weekStart: string): string {
  const full = faDate(weekStart);
  const parts = full.split('/');
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : full;
}
