import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { REPO_ROOT } from '../src/deploy-check';

const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), 'utf8');

/** Every ```sql / ```yaml fence, including ones indented inside list items (dedented). */
function fences(markdown: string, lang: string): string[] {
  const re = new RegExp(`^([ \\t]*)\`\`\`${lang}[ \\t]*\\n([\\s\\S]*?)^\\1\`\`\`[ \\t]*$`, 'gm');
  return [...markdown.matchAll(re)].map((m) => {
    const indent = m[1]!.length;
    return m[2]!
      .split('\n')
      .map((l) => l.slice(Math.min(indent, l.length - l.trimStart().length)))
      .join('\n')
      .trim();
  });
}

/** Metric names the exporter can emit (parsed from its source, so the docs cannot drift). */
function exporterMetrics(): Set<string> {
  const src = ['collect.ts', 'server.ts'].map((f) => read(`tools/metrics-exporter/src/${f}`)).join('\n');
  return new Set([...src.matchAll(/name: '(tadv_[a-z_]+)'/g)].map((m) => m[1]!));
}

describe('docs/ops/monitoring.md alert rules', () => {
  const yamlBlocks = fences(read('docs/ops/monitoring.md'), 'yaml');
  const rules = yamlBlocks.flatMap((y) => (parseYaml(y) as { groups: { rules: { alert: string; expr: string; labels?: { severity?: string } }[] }[] }).groups.flatMap((g) => g.rules));

  it('parse as a PrometheusRule group with severities', () => {
    expect(rules.length).toBeGreaterThanOrEqual(10);
    for (const r of rules) {
      expect(r.alert, JSON.stringify(r)).toMatch(/^Tadv[A-Za-z]+$/);
      expect(['critical', 'warning']).toContain(r.labels?.severity);
    }
    expect(new Set(rules.map((r) => r.alert)).size).toBe(rules.length);
  });

  it('only reference metrics the exporter emits', () => {
    const known = exporterMetrics();
    expect(known.has('tadv_queue_load')).toBe(true);
    for (const r of rules) {
      for (const m of r.expr.matchAll(/\btadv_[a-z_]+/g)) expect(known, `${r.alert}: ${m[0]}`).toContain(m[0]);
    }
  });

  it('the metric table documents every exporter metric', () => {
    const doc = read('docs/ops/monitoring.md');
    for (const m of exporterMetrics()) expect(doc, m).toContain(`\`${m}\``);
  });
});

describe('ad-hoc SQL in ops and legal docs runs against the schema', () => {
  let tdb: TestDatabase;
  let client: pg.Client;
  const docs = ['docs/ops/runbook.md', 'docs/legal/content-policy-fa.md'];
  const snippets = docs.flatMap((d) => fences(read(d), 'sql').map((sql, i) => ({ id: `${d}#${i + 1}`, sql })));

  beforeAll(async () => {
    tdb = await createTestDatabase('opscheck_docsql', { seed: true });
    client = new pg.Client({ connectionString: tdb.url });
    await client.connect();
  });
  afterAll(async () => {
    await client?.end();
    await tdb?.drop();
  });

  it('finds the snippets', () => {
    expect(snippets.length).toBeGreaterThanOrEqual(2);
  });

  it('every snippet executes read-only', async () => {
    for (const s of snippets) {
      await client.query('BEGIN READ ONLY');
      try {
        await expect(client.query(s.sql), s.id).resolves.toBeDefined();
      } finally {
        await client.query('ROLLBACK');
      }
    }
  });
});
