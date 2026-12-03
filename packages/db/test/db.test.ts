import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emptyProjectDoc } from '@tadvingari/shared';
import { createTestDatabase, type TestDatabase } from '../src/testing';
import { and, eq, schema, seedDatabase, sql } from '../src/index';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase('db_pkg', { seed: true });
});

afterAll(async () => {
  await t?.drop();
});

describe('createTestDatabase', () => {
  it('creates a uniquely named, migrated database', async () => {
    expect(t.name).toMatch(/^t_db_pkg_[0-9a-z]+_[0-9a-f]{8}$/);
    expect(t.url).toContain(t.name);
    const rows = await t.db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'`);
    expect(rows.rows[0]!.n).toBeGreaterThanOrEqual(38);
  });

  it('drop() removes the database and is idempotent', async () => {
    const other = await createTestDatabase('drop_me');
    await other.drop();
    await other.drop();
    const client = new pg.Client({ connectionString: t.url });
    await client.connect();
    const { rows } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [other.name]);
    await client.end();
    expect(rows).toHaveLength(0);
  });
});

describe('seed', () => {
  it('seeds plans, packages, pricing, admin and music idempotently', async () => {
    const before = await t.db.select().from(schema.plans);
    expect(before.map((p) => p.id).sort()).toEqual(['business', 'free', 'pro']);
    const pro = before.find((p) => p.id === 'pro')!;
    expect(pro.monthlyTokens).toBe(200);
    expect(pro.entitlements.maxQuality).toBe('1080p');

    // admin edit survives a non-forced re-seed
    await t.db.update(schema.plans).set({ priceMonthlyRial: 123 }).where(eq(schema.plans.id, 'pro'));
    await seedDatabase(t.db);
    const [proAfter] = await t.db.select().from(schema.plans).where(eq(schema.plans.id, 'pro'));
    expect(proAfter!.priceMonthlyRial).toBe(123);
    await seedDatabase(t.db, { force: true });
    const [proForced] = await t.db.select().from(schema.plans).where(eq(schema.plans.id, 'pro'));
    expect(proForced!.priceMonthlyRial).toBe(2_990_000);

    const packages = await t.db.select().from(schema.tokenPackages);
    expect(packages).toHaveLength(4);
    expect(packages.every((p) => p.priceRial > 0 && typeof p.discountPercent === 'number')).toBe(true);

    const cfg = await t.db.select().from(schema.pricingConfig).where(eq(schema.pricingConfig.key, 'fx_rate_rial_per_usd'));
    expect(cfg[0]!.value).toBe(1_000_000);

    const admins = await t.db.select().from(schema.users).where(eq(schema.users.role, 'admin'));
    expect(admins).toHaveLength(1);
    expect(admins[0]!.phone).toBe('09120000000');

    const [wallet] = await t.db.select().from(schema.wallets).where(eq(schema.wallets.userId, admins[0]!.id));
    expect(wallet!.balance).toBe(1000);
    const ledger = await t.db.select().from(schema.walletTransactions).where(eq(schema.walletTransactions.walletId, wallet!.id));
    expect(ledger).toHaveLength(1);
    expect(ledger[0]!.balanceAfter).toBe(1000);

    const music = await t.db.select().from(schema.musicTracks);
    expect(music.length).toBeGreaterThanOrEqual(10);
    expect(music.some((m) => m.kind === 'sfx')).toBe(true);
  });
});

describe('schema constraints & types', () => {
  it('enforces wallet invariants', async () => {
    const [u] = await t.db.insert(schema.users).values({ phone: '09350000001' }).returning();
    await expect(t.db.insert(schema.wallets).values({ ownerType: 'team', userId: u!.id })).rejects.toThrow();
    const [w] = await t.db.insert(schema.wallets).values({ ownerType: 'user', userId: u!.id }).returning();
    await expect(t.db.update(schema.wallets).set({ reserved: 5 }).where(eq(schema.wallets.id, w!.id))).rejects.toThrow();
    await expect(t.db.insert(schema.wallets).values({ ownerType: 'user', userId: u!.id })).rejects.toThrow();
  });

  it('round-trips projects with jsonb ProjectDoc and current version', async () => {
    const [u] = await t.db.insert(schema.users).values({ phone: '09350000002' }).returning();
    const [p] = await t.db.insert(schema.projects).values({ userId: u!.id, title: 'پروژهٔ آزمایشی', aspect: '9:16' }).returning();
    const doc = emptyProjectDoc('9:16');
    const [v] = await t.db.insert(schema.projectVersions).values({ projectId: p!.id, doc, createdById: u!.id }).returning();
    await t.db.update(schema.projects).set({ currentVersionId: v!.id }).where(eq(schema.projects.id, p!.id));

    const found = await t.db.query.projects.findFirst({
      where: eq(schema.projects.id, p!.id),
      with: { currentVersion: true },
    });
    expect(found!.title).toBe('پروژهٔ آزمایشی');
    expect(found!.currentVersion!.doc).toEqual(doc);
    expect(found!.createdAt).toBeInstanceOf(Date);
  });

  it('stores jobs with typed enums and numeric provider cost', async () => {
    const [j] = await t.db
      .insert(schema.jobs)
      .values({ type: 'transcribe', queue: 'ai', input: { assetId: 'x', language: 'fa' }, providerCostUsd: 0.0123 })
      .returning();
    expect(j!.status).toBe('queued');
    expect(j!.progress).toBe(0);
    expect(j!.providerCostUsd).toBeCloseTo(0.0123);
    const rows = await t.db.select().from(schema.jobs).where(and(eq(schema.jobs.type, 'transcribe'), eq(schema.jobs.status, 'queued')));
    expect(rows).toHaveLength(1);
  });

  it('allocates invoice numbers per fiscal year without gaps', async () => {
    const next = async (year: number) => {
      const [row] = await t.db
        .insert(schema.invoiceCounters)
        .values({ fiscalYear: year, lastSeq: 1 })
        .onConflictDoUpdate({ target: schema.invoiceCounters.fiscalYear, set: { lastSeq: sql`${schema.invoiceCounters.lastSeq} + 1` } })
        .returning();
      return row!.lastSeq;
    };
    expect(await next(1405)).toBe(1);
    expect(await next(1405)).toBe(2);
    expect(await next(1406)).toBe(1);
  });
});
