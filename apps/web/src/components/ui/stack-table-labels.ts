/*
 * Column labels for stacked-card tables (pure; unit tested). On phones `.table-stack` turns each
 * row into a card and shows every cell's column label from its `data-label` (globals.css).
 */

export interface HeaderCell {
  /** Visible header text. */
  text: string;
  /** The header only holds screen-reader text (e.g. an «actions» column): no visible label. */
  srOnly: boolean;
  colSpan: number;
  /** `data-stack-label` on the header overrides its text ('' = no label). */
  explicit: string | null;
}

/** One label per column (expanded by colSpan); null where the card shows no label. */
export function columnLabels(headers: readonly HeaderCell[]): (string | null)[] {
  const out: (string | null)[] = [];
  for (const h of headers) {
    const raw = h.explicit ?? (h.srOnly ? '' : h.text);
    const label = raw.replace(/\s+/g, ' ').trim() || null;
    for (let i = 0; i < Math.max(1, h.colSpan); i++) out.push(label);
  }
  return out;
}

/** Column index of each cell in a row, honouring colSpan. */
export function cellColumns(colSpans: readonly number[]): number[] {
  const out: number[] = [];
  let col = 0;
  for (const span of colSpans) {
    out.push(col);
    col += Math.max(1, span);
  }
  return out;
}
