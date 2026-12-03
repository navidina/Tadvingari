import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';
import { DEFAULT_TOKEN_PRICING } from '@tadvingari/shared';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DOCS } from '../src/kpi-cli';
import { readSqlBlocks, type SqlBlock } from '../src/sql-blocks';

const U = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('docs/product/growth-referral.md SQL', () => {
  let tdb: TestDatabase;
  let client: pg.Client;
  let blocks: SqlBlock[];
  const q = async (name: string) => {
    const b = blocks.find((x) => x.name === name);
    if (!b) throw new Error(`missing block ${name}`);
    return (await client.query(b.sql)).rows as Record<string, unknown>[];
  };

  beforeAll(async () => {
    blocks = await readSqlBlocks([DOCS.growth]);
    tdb = await createTestDatabase('opscheck_growth', { seed: true });
    client = new pg.Client({ connectionString: tdb.url });
    await client.connect();
    // u1 refers u3 (u3 paid → rewarded); u2 is an affiliate who brought u4 (one paid commission)
    // and u5 (pending); u6 signed up 40 days ago without a code; an admin is ignored.
    await client.query(`
      INSERT INTO users (id, phone, role, status, created_at) VALUES
        ('${U(1)}', '09121000001', 'user', 'active', now() - interval '45 days'),
        ('${U(2)}', '09121000002', 'user', 'active', now() - interval '45 days'),
        ('${U(3)}', '09121000003', 'user', 'active', now() - interval '2 days'),
        ('${U(4)}', '09121000004', 'user', 'active', now() - interval '3 days'),
        ('${U(5)}', '09121000005', 'user', 'active', now() - interval '4 days'),
        ('${U(6)}', '09121000006', 'user', 'active', now() - interval '40 days'),
        ('${U(7)}', '09121000007', 'admin', 'active', now() - interval '1 day');
      UPDATE users SET referred_by_id = '${U(1)}' WHERE id = '${U(3)}';
      UPDATE users SET referred_by_id = '${U(2)}' WHERE id IN ('${U(4)}', '${U(5)}');
      INSERT INTO affiliates (id, user_id, display_name, code, commission_percent) VALUES
        ('00000000-0000-4000-8000-0000000000e1', '${U(2)}', 'سارا آشپز', 'SARA_COOK', 20);
      INSERT INTO referrals (code, referrer_id, referee_id, affiliate_id, status, referrer_reward_tokens, referee_reward_tokens, created_at) VALUES
        ('U1CODE', '${U(1)}', '${U(3)}', NULL, 'rewarded', 20, 5, now() - interval '2 days'),
        ('SARA_COOK', '${U(2)}', '${U(4)}', '00000000-0000-4000-8000-0000000000e1', 'rewarded', 0, 5, now() - interval '3 days'),
        ('SARA_COOK', '${U(2)}', '${U(5)}', '00000000-0000-4000-8000-0000000000e1', 'pending', 0, 5, now() - interval '4 days');
      INSERT INTO payments (id, user_id, purpose, gateway, amount_rial, status, paid_at) VALUES
        ('00000000-0000-4000-8000-0000000000d1', '${U(3)}', 'token_package', 'mock', 1100000, 'paid', now() - interval '1 day'),
        ('00000000-0000-4000-8000-0000000000d2', '${U(4)}', 'subscription', 'mock', 2200000, 'paid', now() - interval '1 day');
      INSERT INTO invoices (number, fiscal_year, seq, payment_id, user_id, seller, items, subtotal_rial, vat_percent, vat_rial, total_rial) VALUES
        ('1405-000001', 1405, 1, '00000000-0000-4000-8000-0000000000d1', '${U(3)}', '{}', '[]', 1000000, 10, 100000, 1100000),
        ('1405-000002', 1405, 2, '00000000-0000-4000-8000-0000000000d2', '${U(4)}', '{}', '[]', 2000000, 10, 200000, 2200000);
      INSERT INTO affiliate_commissions (affiliate_id, payment_id, amount_rial, status) VALUES
        ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000d2', 400000, 'pending');
    `);
  });

  afterAll(async () => {
    await client?.end();
    await tdb?.drop();
  });

  it('defines the growth KPIs', () => {
    expect(blocks.map((b) => b.name).sort()).toEqual(['affiliate_performance', 'referral_acquisition_cost_30d', 'referral_funnel_30d', 'referral_share_of_signups']);
  });

  it('referral funnel splits user and affiliate channels', async () => {
    const rows = await q('referral_funnel_30d');
    const by = Object.fromEntries(rows.map((r) => [r.channel, r]));
    expect(Number(by.user!.referred_signups)).toBe(1);
    expect(Number(by.user!.paid_referees)).toBe(1);
    expect(Number(by.user!.referrer_tokens)).toBe(20);
    expect(Number(by.affiliate!.referred_signups)).toBe(2);
    expect(Number(by.affiliate!.paid_pct)).toBe(50);
    expect(Number(by.affiliate!.referee_tokens)).toBe(10);
  });

  it('share of signups and k-factor proxy exclude admins', async () => {
    const r = (await q('referral_share_of_signups'))[0]!;
    expect(Number(r.signups_30d)).toBe(3);
    expect(Number(r.referred_30d)).toBe(3);
    expect(Number(r.referred_pct)).toBe(100);
    expect(Number(r.k_factor_proxy)).toBe(1); // 3 referred / 3 signups 30–60 days ago (u1, u2, u6)
  });

  it('affiliate performance reports revenue and commission by status', async () => {
    const [a] = await q('affiliate_performance');
    expect(a).toMatchObject({ code: 'SARA_COOK', status: 'active' });
    expect(Number(a!.referees)).toBe(2);
    expect(Number(a!.paid_payments)).toBe(1);
    expect(Number(a!.revenue_rial)).toBe(2_000_000);
    expect(Number(a!.commission_due_rial)).toBe(400_000);
    expect(Number(a!.commission_paid_rial)).toBe(0);
  });

  it('acquisition cost = reward tokens at cost + commission, against referee revenue', async () => {
    const r = (await q('referral_acquisition_cost_30d'))[0]!;
    const tokenCost = DEFAULT_TOKEN_PRICING.costUsdPerToken * DEFAULT_TOKEN_PRICING.fxRate; // seeded pricing_config
    expect(Number(r.reward_tokens)).toBe(35); // 3 × 5 welcome + 20 referrer
    expect(Number(r.reward_cost_rial)).toBe(Math.round(35 * tokenCost));
    expect(Number(r.commission_rial)).toBe(400_000);
    expect(Number(r.referee_revenue_rial)).toBe(3_000_000);
    expect(Number(r.cost_pct_of_revenue)).toBeCloseTo((100 * (35 * tokenCost + 400_000)) / 3_000_000, 1);
  });
});
