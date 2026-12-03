import { describe, expect, it } from 'vitest';
import { cellColumns, columnLabels } from './stack-table-labels';

const h = (text: string, extra: Partial<{ srOnly: boolean; colSpan: number; explicit: string | null }> = {}) => ({ text, srOnly: false, colSpan: 1, explicit: null, ...extra });

describe('stacked table labels', () => {
  it('uses the header text, trimmed, one per column', () => {
    expect(columnLabels([h(' شماره '), h('مبلغ\n کل'), h('تاریخ')])).toEqual(['شماره', 'مبلغ کل', 'تاریخ']);
  });
  it('screen-reader-only and empty headers give no visible label; explicit labels win', () => {
    expect(columnLabels([h('عملیات', { srOnly: true }), h(''), h('x', { explicit: 'برچسب' }), h('y', { explicit: '' })])).toEqual([null, null, 'برچسب', null]);
  });
  it('expands colSpan and maps cells to columns', () => {
    expect(columnLabels([h('الف', { colSpan: 2 }), h('ب')])).toEqual(['الف', 'الف', 'ب']);
    expect(cellColumns([1, 2, 1])).toEqual([0, 1, 3]);
    expect(cellColumns([0, 1])).toEqual([0, 1]);
  });
});
