/*
 * Extract the named SQL blocks from Markdown docs. A block is a ```sql fence whose first line is
 * `-- kpi: <name>` or `-- gate: <name>`. docs/product/kpis.md and phase-gates.md are the single
 * source of the KPI queries: the KPI CLI runs them and the ops-check tests execute them.
 */
import { readFile } from 'node:fs/promises';

export interface SqlBlock {
  kind: 'kpi' | 'gate';
  name: string;
  sql: string;
  /** Source file and 1-based line of the opening fence. */
  file: string;
  line: number;
}

const FENCE_RE = /^```sql[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
const NAME_RE = /^--\s*(kpi|gate):\s*([a-z0-9_]+)\s*$/;

export function extractSqlBlocks(markdown: string, file = '<inline>'): SqlBlock[] {
  const out: SqlBlock[] = [];
  const seen = new Set<string>();
  for (const m of markdown.matchAll(FENCE_RE)) {
    const body = m[1]!;
    const first = body.split('\n', 1)[0]!.trim();
    const named = NAME_RE.exec(first);
    if (!named) continue;
    const name = named[2]!;
    if (seen.has(name)) throw new Error(`${file}: duplicate SQL block name "${name}"`);
    seen.add(name);
    const line = markdown.slice(0, m.index).split('\n').length;
    out.push({ kind: named[1] as 'kpi' | 'gate', name, sql: body.trim(), file, line });
  }
  return out;
}

export async function readSqlBlocks(files: readonly string[]): Promise<SqlBlock[]> {
  const all: SqlBlock[] = [];
  const names = new Set<string>();
  for (const f of files) {
    for (const b of extractSqlBlocks(await readFile(f, 'utf8'), f)) {
      if (names.has(b.name)) throw new Error(`duplicate SQL block name "${b.name}" (${f})`);
      names.add(b.name);
      all.push(b);
    }
  }
  return all;
}
