import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';
import { DEFAULT_TOKEN_PRICING, priceTokenRial } from '@tadvingari/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOCS, runBlocks } from '../src/kpi-cli';
import { extractSqlBlocks, readSqlBlocks, type SqlBlock } from '../src/sql-blocks';

describe('extractSqlBlocks', () => {
  it('extracts only named sql fences', () => {
    const md = 'x\n```sql\n-- kpi: a_b\nSELECT 1;\n```\n\n```sql\nSELECT 2;\n```\n```sql\n-- gate: g1\nSELECT 3;\n```\n';
    const blocks = extractSqlBlocks(md, 'f.md');
    expect(blocks.map((b) => [b.kind, b.name, b.line])).toEqual([
      ['kpi', 'a_b', 2],
      ['gate', 'g1', 10],
    ]);
  });
  it('rejects duplicate names', () => {
    expect(() => extractSqlBlocks('```sql\n-- kpi: x\nSELECT 1;\n```\n```sql\n-- kpi: x\nSELECT 2;\n```\n')).toThrow(/duplicate/);
  });
});

const REQUIRED_KPIS = [
  'weekly_exported_videos',
  'wau',
  'week2_retention',
  'paying_users',
  'ai_gross_margin',
  'business_customers',
  'waitlist_size',
];

describe('docs/product SQL against a migrated database', () => {
  let tdb: TestDatabase;
  let client: pg.Client;
  let blocks: SqlBlock[];
  const q = async (name: string) => {
    const b = blocks.find((x) => x.name === name);
    if (!b) throw new Error(`missing block ${name}`);
    return (await client.query(b.sql)).rows as Record<string, unknown>[];
  };

  beforeAll(async () => {
    blocks = await readSqlBlocks([DOCS.kpis, DOCS.gates, DOCS.growth]);
    tdb = await createTestDatabase('opscheck_kpi', { seed: true });
    client = new pg.Client({ connectionString: tdb.url });
    await client.connect();
    // Fixture: timestamps relative to now() so the rolling windows are deterministic.
    await client.query(`
      INSERT INTO users (id, phone, role, status, created_at) VALUES
        ('00000000-0000-4000-8000-000000000001', '09120000001', 'user', 'active', now() - interval '20 days'),
        ('00000000-0000-4000-8000-000000000002', '09120000002', 'user', 'active', now() - interval '20 days'),
        ('00000000-0000-4000-8000-000000000003', '09120000003', 'user', 'active', now() - interval '2 days'),
        ('00000000-0000-4000-8000-000000000004', '09120000004', 'admin', 'active', now() - interval '20 days'),
        ('00000000-0000-4000-8000-000000000005', '09120000005', 'user', 'deleted', now() - interval '3 days');

      INSERT INTO teams (id, name, owner_id, plan) VALUES
        ('00000000-0000-4000-8000-0000000000a1', 'فروشگاه نمونه', '00000000-0000-4000-8000-000000000002', 'business');
      INSERT INTO team_members (team_id, user_id, role) VALUES
        ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000002', 'owner');
      INSERT INTO subscriptions (owner_type, team_id, plan_id, status, current_period_start, current_period_end) VALUES
        ('team', '00000000-0000-4000-8000-0000000000a1', 'business', 'active', now() - interval '5 days', now() + interval '25 days');

      INSERT INTO projects (id, user_id, title) VALUES
        ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-000000000001', 'ریلز'),
        ('00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-000000000002', 'محصول');

      INSERT INTO analytics_events (user_id, event, ts) VALUES
        ('00000000-0000-4000-8000-000000000001', 'login', now() - interval '12 days'),      -- u1: day 8 → week-2 retained
        ('00000000-0000-4000-8000-000000000001', 'login', now() - interval '1 day'),
        ('00000000-0000-4000-8000-000000000002', 'page_view', now() - interval '12 days'),  -- page views do not count
        ('00000000-0000-4000-8000-000000000002', 'page_view', now() - interval '1 day'),
        ('00000000-0000-4000-8000-000000000003', 'project_opened', now() - interval '1 day'),
        ('00000000-0000-4000-8000-000000000003', 'asset_uploaded', now() - interval '1 day'),
        ('00000000-0000-4000-8000-000000000004', 'login', now() - interval '1 day'),         -- admin excluded
        ('00000000-0000-4000-8000-000000000003', 'template_applied', now() - interval '1 day');
      UPDATE analytics_events SET props = '{"templateId":"caption.karaoke"}' WHERE event = 'template_applied';

      INSERT INTO jobs (type, status, queue, priority, user_id, team_id, project_id, api_key_id, input, output, tokens_charged, provider_cost_usd, created_at, started_at, finished_at) VALUES
        ('render', 'succeeded', 'render', 10, '00000000-0000-4000-8000-000000000001', NULL, '00000000-0000-4000-8000-0000000000b1', NULL,
          '{"versionId":"v1","quality":"720p","watermark":true}', '{"durationSec":30,"renderMs":60000}', 0, NULL, now() - interval '62 minutes', now() - interval '61 minutes', now() - interval '60 minutes'),
        ('render', 'succeeded', 'render', 10, '00000000-0000-4000-8000-000000000001', NULL, '00000000-0000-4000-8000-0000000000b1', NULL,
          '{"versionId":"v1","quality":"720p","watermark":true}', '{"durationSec":30,"renderMs":58000}', 0, NULL, now() - interval '62 minutes', now() - interval '61 minutes', now() - interval '60 minutes'),
        ('render', 'succeeded', 'render', 10, '00000000-0000-4000-8000-000000000001', NULL, '00000000-0000-4000-8000-0000000000b1', NULL,
          '{"versionId":"v2","quality":"720p","watermark":true}', '{"durationSec":30,"renderMs":55000}', 0, NULL, now() - interval '62 minutes', now() - interval '61 minutes', now() - interval '60 minutes'),
        ('render', 'succeeded', 'render', 1, NULL, '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000b2', '00000000-0000-4000-8000-0000000000c1',
          '{"versionId":"v9","quality":"1080p","watermark":false}', '{"durationSec":15,"renderMs":50000}', 0, NULL, now() - interval '62 minutes', now() - interval '61 minutes', now() - interval '60 minutes'),
        ('render', 'failed', 'render', 10, '00000000-0000-4000-8000-000000000001', NULL, '00000000-0000-4000-8000-0000000000b1', NULL,
          '{"versionId":"v3","quality":"720p","watermark":true}', NULL, 0, NULL, now() - interval '62 minutes', now() - interval '61 minutes', now() - interval '60 minutes'),
        ('transcribe', 'succeeded', 'ai', 10, '00000000-0000-4000-8000-000000000003', NULL, NULL, NULL,
          '{"assetId":"a1"}', '{}', 2, 0.002, now() - interval '1 day', now() - interval '1 day', now() - interval '1 day');

      INSERT INTO payments (id, user_id, purpose, gateway, amount_rial, status, paid_at) VALUES
        ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000001', 'token_package', 'mock', 1100000, 'paid', now() - interval '3 days');
      INSERT INTO invoices (number, fiscal_year, seq, payment_id, user_id, seller, items, subtotal_rial, vat_percent, vat_rial, total_rial) VALUES
        ('1405-000001', 1405, 1, '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-000000000001', '{}', '[]', 1000000, 10, 100000, 1100000);

      INSERT INTO waitlist_entries (phone, source, note) VALUES
        ('09120000003', 'instagram', NULL),
        ('09129999991', 'instagram', 'presale'),
        ('09129999992', NULL, NULL);
    `);
  });

  afterAll(async () => {
    await client?.end();
    await tdb?.drop();
  });

  it('documents every roadmap KPI', () => {
    for (const k of REQUIRED_KPIS) expect(blocks.map((b) => b.name)).toContain(k);
  });

  it('every block runs without error', async () => {
    for (const b of blocks) {
      await expect(client.query(b.sql), `${b.name} (${b.file}:${b.line})`).resolves.toBeDefined();
    }
  });

  it('weekly exported videos counts unique project versions', async () => {
    const rows = await q('weekly_exported_videos');
    const sum = (k: string) => rows.reduce((s, r) => s + Number(r[k]), 0);
    expect(sum('exported_videos')).toBe(3);
    expect(sum('exported_via_api')).toBe(1);
    expect(sum('render_jobs')).toBe(4);
    for (const r of rows) expect((r.week_start as Date).getDay()).toBe(6); // Saturday
  });

  it('WAU excludes page views, admins and deleted users', async () => {
    expect(Number((await q('wau'))[0]!.wau)).toBe(2);
  });

  it('week-2 retention', async () => {
    const rows = await q('week2_retention');
    expect(rows.reduce((s, r) => s + Number(r.signups), 0)).toBe(2);
    expect(rows.reduce((s, r) => s + Number(r.retained_week2), 0)).toBe(1);
  });

  it('paying users include team owners with an active subscription', async () => {
    const r = (await q('paying_users'))[0]!;
    expect(Number(r.paying_users)).toBe(2);
    expect(Number(r.wau)).toBe(2);
    expect(Number(r.paying_pct_of_wau)).toBe(100);
  });

  it('AI gross margin uses the token price formula', async () => {
    const rows = await q('ai_gross_margin');
    const total = rows.find((r) => r.type === null)!;
    const price = priceTokenRial(DEFAULT_TOKEN_PRICING);
    expect(Number(total.revenue_rial)).toBe(2 * price);
    expect(Number(total.provider_cost_rial)).toBe(Math.round(0.002 * DEFAULT_TOKEN_PRICING.fxRate));
    expect(Number(total.gross_margin)).toBeCloseTo(1 - (0.002 * DEFAULT_TOKEN_PRICING.fxRate) / (2 * price), 3);
    const cash = (await q('ai_gross_margin_cash'))[0]!;
    expect(Number(cash.revenue_rial)).toBe(1_000_000);
  });

  it('business customers and API usage', async () => {
    const r = (await q('business_customers'))[0]!;
    expect(Number(r.business_customers)).toBe(1);
    expect(Number(r.api_active_teams)).toBe(1);
  });

  it('waitlist size and conversion', async () => {
    const r = (await q('waitlist_size'))[0]!;
    expect(Number(r.waitlist_entries)).toBe(3);
    expect(Number(r.registered_users)).toBe(3);
    expect(Number(r.waitlist_converted)).toBe(1);
    const bySource = await q('waitlist_by_source');
    expect(bySource[0]).toMatchObject({ source: 'instagram' });
  });

  it('gate queries', async () => {
    expect(Number((await q('gate0_presale_intent'))[0]!.presale_intent)).toBe(1);
    const rel = (await q('gate_render_reliability'))[0]!;
    expect(Number(rel.finished_renders)).toBe(5);
    expect(Number(rel.success_pct)).toBe(80);
    const tpl = await q('gate_template_usage');
    expect(tpl[0]).toMatchObject({ template_id: 'caption.karaoke' });
    const minutes = await q('render_minutes_30d');
    expect(Number(minutes.find((r) => r.quality === '720p')!.renders)).toBe(3);
  });

  it('the KPI runner executes inside a read-only transaction', async () => {
    const md = await runBlocks(client, blocks.filter((b) => b.name === 'wau'));
    expect(md).toContain('## wau');
    const write: SqlBlock = { kind: 'kpi', name: 'evil', sql: 'DELETE FROM users', file: 'x', line: 1 };
    await expect(runBlocks(client, [write])).rejects.toThrow(/read-only/);
    expect(Number((await client.query('SELECT count(*) FROM users')).rows[0].count)).toBeGreaterThan(0);
  });
});
