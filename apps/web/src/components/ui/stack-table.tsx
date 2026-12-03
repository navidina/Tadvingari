'use client';

/*
 * <StackTable>: a normal table on tablets and desktops; under 640 px every row becomes a card
 * with «label: value» lines (CSS in globals.css, `.table-stack`). Cell labels are copied from the
 * header row into `data-label` (cells that set their own `data-label` keep it), and rows that
 * appear later (pagination, live updates) are labelled too.
 */
import { useLayoutEffect, useRef, type ReactNode, type TableHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import { cellColumns, columnLabels } from './stack-table-labels';

const AUTO = 'data-label-auto';

function labelTable(table: HTMLTableElement): void {
  const head = table.tHead?.rows[0];
  if (!head) return;
  const labels = columnLabels(
    [...head.cells].map((th) => {
      const sr = th.querySelector('.sr-only');
      return {
        text: th.textContent ?? '',
        srOnly: Boolean(sr) && (sr!.textContent ?? '').trim() === (th.textContent ?? '').trim(),
        colSpan: th.colSpan || 1,
        explicit: th.getAttribute('data-stack-label'),
      };
    }),
  );
  for (const body of table.tBodies) {
    for (const row of body.rows) {
      const cells = [...row.cells];
      const cols = cellColumns(cells.map((c) => c.colSpan || 1));
      cells.forEach((cell, i) => {
        if (cell.hasAttribute('data-label') && !cell.hasAttribute(AUTO)) return;
        const label = labels[cols[i]!] ?? null;
        if (label) {
          cell.setAttribute('data-label', label);
          cell.setAttribute(AUTO, '');
        } else if (cell.hasAttribute(AUTO)) {
          cell.removeAttribute('data-label');
          cell.removeAttribute(AUTO);
        }
      });
    }
  }
}

export function StackTable({ className, children, ...rest }: TableHTMLAttributes<HTMLTableElement> & { children: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const table = ref.current;
    if (!table) return;
    labelTable(table);
    if (typeof MutationObserver === 'undefined') return;
    const mo = new MutationObserver(() => labelTable(table));
    mo.observe(table, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, []);
  return (
    <table ref={ref} className={cn('table-stack w-full', className)} {...rest}>
      {children}
    </table>
  );
}
