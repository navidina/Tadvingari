#!/usr/bin/env -S tsx
/*
 * KPI report: runs the named queries from docs/product/kpis.md (and phase-gates.md) against
 * DATABASE_URL (use a read-only replica in production) and prints a Markdown report.
 *
 *   pnpm --filter @tadvingari/ops-check kpi [--only wau,weekly_exported_videos] [--gates] [--growth] [--out report.md]
 */
import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { readSqlBlocks, type SqlBlock } from './sql-blocks';

export const DOCS = {
  kpis: fileURLToPath(new URL('../../../docs/product/kpis.md', import.meta.url)),
  gates: fileURLToPath(new URL('../../../docs/product/phase-gates.md', import.meta.url)),
  growth: fileURLToPath(new URL('../../../docs/product/growth-referral.md', import.meta.url)),
};

function cell(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).replace(/\|/g, '\\|');
}

export function resultTable(rows: Record<string, unknown>[], fields: string[]): string {
  if (rows.length === 0) return '_بدون ردیف_';
  return [`| ${fields.join(' | ')} |`, `|${fields.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${fields.map((f) => cell(r[f])).join(' | ')} |`)].join('\n');
}

/** Run blocks in a READ ONLY transaction so a KPI query can never modify data. */
export async function runBlocks(client: pg.ClientBase, blocks: readonly SqlBlock[]): Promise<string> {
  const out: string[] = [`# گزارش شاخص‌ها — ${new Date().toISOString()}`, ''];
  await client.query('BEGIN READ ONLY');
  try {
    for (const b of blocks) {
      const res = await client.query(b.sql);
      out.push(`## ${b.name}`, '', resultTable(res.rows as Record<string, unknown>[], res.fields.map((f) => f.name)), '');
    }
  } finally {
    await client.query('ROLLBACK');
  }
  return out.join('\n');
}

export async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { only: { type: 'string' }, gates: { type: 'boolean' }, growth: { type: 'boolean' }, out: { type: 'string' }, url: { type: 'string' } },
  });
  const url = values.url ?? process.env.KPI_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('set DATABASE_URL (or KPI_DATABASE_URL / --url)');
  let blocks = await readSqlBlocks([DOCS.kpis, ...(values.gates ? [DOCS.gates] : []), ...(values.growth ? [DOCS.growth] : [])]);
  if (values.only) {
    const wanted = new Set(values.only.split(',').map((s) => s.trim()));
    const unknown = [...wanted].filter((w) => !blocks.some((b) => b.name === w));
    if (unknown.length) throw new Error(`unknown KPI: ${unknown.join(', ')}`);
    blocks = blocks.filter((b) => wanted.has(b.name));
  }
  const client = new pg.Client({ connectionString: url, application_name: 'tadvingari-kpi' });
  await client.connect();
  try {
    const md = await runBlocks(client, blocks);
    if (values.out) await writeFile(resolve(values.out), md);
    else process.stdout.write(`${md}\n`);
  } finally {
    await client.end();
  }
  return 0;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    },
  );
}
