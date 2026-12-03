import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, type Database } from '@tadvingari/db';
import type { TestDatabase } from '@tadvingari/db/testing';
import { priceTokenRial, type TemplateMeta } from '@tadvingari/shared';
import {
  addDays,
  approveTemplate,
  archiveTemplate,
  credit,
  earningsSummary,
  estimateOp,
  getBalance,
  getOrCreateWallet,
  getPricingHistory,
  getTokenPricing,
  grossMarginReport,
  InsufficientTokensError,
  isValidIranIban,
  jobGrossMargin,
  listMarketplace,
  listPayouts,
  listPurchases,
  listReviewQueue,
  listTokenPackages,
  pricingReview,
  processPayout,
  purchaseTemplate,
  recomputePackagePrices,
  rejectTemplate,
  requestPayout,
  resubmitTemplate,
  setPricingConfig,
  submitTemplate,
} from '../src/index';
import { createBillingTestDb, createUser } from './helpers';

let t: TestDatabase;
let db: Database;

beforeAll(async () => {
  t = await createBillingTestDb('pricing_mp', true);
  db = t.db;
});
afterAll(async () => {
  await t?.drop();
});

describe('pricing', () => {
  it('derives the token price from pricing_config and records history', async () => {
    const before = await getTokenPricing(db);
    expect(before.pricePerTokenRial).toBe(priceTokenRial({ costUsdPerToken: 0.01, fxRate: 1_000_000, fxBuffer: 0.15, margin: 2.5 }));
    const admin = await createUser(db, { role: 'admin' });
    await setPricingConfig(db, { key: 'fx_rate_rial_per_usd', value: 1_200_000, changedById: admin.id });
    const after = await getTokenPricing(db);
    expect(after.fxRate).toBe(1_200_000);
    expect(after.pricePerTokenRial).toBe(priceTokenRial({ costUsdPerToken: 0.01, fxRate: 1_200_000, fxBuffer: 0.15, margin: 2.5 }));
    const history = await getPricingHistory(db, { key: 'fx_rate_rial_per_usd' });
    expect(history[0]).toMatchObject({ value: 1_200_000, previousValue: 1_000_000, changedById: admin.id });
    await setPricingConfig(db, { key: 'fx_rate_rial_per_usd', value: 1_000_000, changedById: admin.id });
  });

  it('prices packages with a volume discount on top of the base token price', async () => {
    const pricing = await getTokenPricing(db);
    const pkgs = await listTokenPackages(db);
    expect(pkgs.map((p) => p.id)).toEqual(['starter', 'creator', 'growth', 'agency']);
    for (const p of pkgs) {
      expect(p.listPriceRial).toBe(p.tokens * pricing.pricePerTokenRial);
      expect(p.priceRial).toBeLessThanOrEqual(p.listPriceRial);
    }
    // Per-token price falls with bigger packs, base price is never cut.
    const perToken = pkgs.map((p) => p.priceRial / p.tokens);
    for (let i = 1; i < perToken.length; i += 1) expect(perToken[i]!).toBeLessThan(perToken[i - 1]!);
    expect(pkgs[0]!.priceRial / pkgs[0]!.tokens).toBe(pricing.pricePerTokenRial);
    expect(await recomputePackagePrices(db)).toBe(4);
    const [row] = await db.select().from(schema.tokenPackages).where(eq(schema.tokenPackages.id, 'growth'));
    expect(row!.priceRial).toBe(pkgs[2]!.priceRial);
  });

  it('estimates ops with DB overrides', async () => {
    expect(await estimateOp(db, 'transcribe', { seconds: 61 })).toMatchObject({ tokens: 2, requiresConfirmation: false });
    await setPricingConfig(db, { key: 'op_costs', value: { transcribe: 2 } });
    const e = await estimateOp(db, 'transcribe', { seconds: 61 });
    expect(e.tokens).toBe(4);
    expect(e.priceRial).toBe(4 * (await getTokenPricing(db)).pricePerTokenRial);
    expect((await estimateOp(db, 'video_gen', { seconds: 12 })).requiresConfirmation).toBe(true);
    await setPricingConfig(db, { key: 'op_costs', value: {} });
  });

  it('computes per-job and aggregate gross margin for the KPI', async () => {
    const pricing = await getTokenPricing(db);
    const m = jobGrossMargin({ tokensCharged: 2, providerCostUsd: 0.004 }, pricing);
    expect(m.revenueRial).toBe(2 * pricing.pricePerTokenRial);
    expect(m.costRial).toBe(4000);
    expect(m.margin).toBeCloseTo(1 - 4000 / (2 * pricing.pricePerTokenRial), 6);

    const u = await createUser(db);
    const now = new Date();
    const finished = new Date(now.getTime() - 3600_000);
    await db.insert(schema.jobs).values([
      { type: 'transcribe', status: 'succeeded', queue: 'ai', userId: u.id, input: {}, tokensCharged: 3, providerCostUsd: 0.006, finishedAt: finished },
      { type: 'transcribe', status: 'succeeded', queue: 'ai', userId: u.id, input: {}, tokensCharged: 1, providerCostUsd: 0.002, finishedAt: finished },
      { type: 'video_gen', status: 'succeeded', queue: 'ai', userId: u.id, input: {}, tokensCharged: 40, providerCostUsd: 0.4, finishedAt: finished },
      { type: 'tts', status: 'failed', queue: 'ai', userId: u.id, input: {}, tokensCharged: 0, providerCostUsd: 0.01, finishedAt: finished },
      { type: 'render', status: 'succeeded', queue: 'render', userId: u.id, input: {}, tokensCharged: 0, providerCostUsd: 0.004, finishedAt: finished },
    ]);
    const report = await grossMarginReport(db, { from: new Date(now.getTime() - 86_400_000), to: now });
    expect(report.jobs).toBe(3);
    expect(report.tokensCharged).toBe(44);
    expect(report.providerCostUsd).toBeCloseTo(0.408, 6);
    expect(report.byType.map((r) => r.type)).toEqual(['transcribe', 'video_gen']);
    expect(report.margin).toBeGreaterThan(0.6);
    expect(report.meetsTarget).toBe(true);
  });

  it('monthly pricing review lists unit economics per op', async () => {
    const review = await pricingReview(db);
    expect(review.target).toBe(0.6);
    const vg = review.ops.find((o) => o.op === 'video_gen')!;
    expect(vg).toMatchObject({ tokensPerUnit: 40, providerUsdPerUnit: 0.4 });
    expect(vg.margin).toBeCloseTo(1 - (0.4 * review.pricing.fxRate) / (40 * review.pricing.pricePerTokenRial), 6);
    expect(review.ops.every((o) => o.minTokensForTarget >= 0)).toBe(true);
    expect(review.packages).toHaveLength(4);
  });
});

const META: Omit<TemplateMeta, 'id'> = {
  kind: 'caption',
  category: 'shop',
  nameFa: 'زیرنویس حراج',
  descriptionFa: 'قالب زیرنویس برای ویدیوهای فروشگاهی',
  tags: ['حراج', 'فروشگاه'],
  premium: false,
  aspects: ['9:16'],
  params: [],
  defaultDuration: 5,
} as Omit<TemplateMeta, 'id'>;

describe('marketplace', () => {
  it('submit → review → approve → list → purchase → earnings → payout', async () => {
    const author = await createUser(db, { name: 'طراح' });
    const admin = await createUser(db, { role: 'admin' });
    const buyer = await createUser(db);
    const tpl = await submitTemplate(db, { authorId: author.id, slug: 'sale-captions', meta: META, priceTokens: 20, sourceHtml: '<div>قالب</div>' });
    expect(tpl).toMatchObject({ status: 'review', templateId: 'mp.sale-captions', authorSharePercent: 70 });
    expect(tpl.meta.id).toBe('mp.sale-captions');
    await expect(submitTemplate(db, { authorId: author.id, slug: 'sale-captions', meta: META, priceTokens: 20, sourceHtml: 'x' })).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
    expect((await listReviewQueue(db)).map((r) => r.id)).toContain(tpl.id);
    expect((await listMarketplace(db)).items.map((r) => r.id)).not.toContain(tpl.id);

    await rejectTemplate(db, { id: tpl.id, adminId: admin.id, reason: 'پیش‌نمایش ندارد' });
    await expect(approveTemplate(db, { id: tpl.id, adminId: admin.id })).rejects.toMatchObject({ code: 'CONFLICT' });
    await resubmitTemplate(db, { id: tpl.id, authorId: author.id, priceTokens: 20 });
    const approved = await approveTemplate(db, { id: tpl.id, adminId: admin.id });
    expect(approved).toMatchObject({ status: 'approved', reviewedById: admin.id });
    const listing = await listMarketplace(db, { q: 'حراج' });
    expect(listing.items.map((r) => r.id)).toContain(tpl.id);
    expect((await listMarketplace(db, { q: 'ناموجود' })).total).toBe(0);

    const wallet = await getOrCreateWallet(db, { type: 'user', userId: buyer.id });
    await expect(purchaseTemplate(db, { marketplaceTemplateId: tpl.id, buyerId: buyer.id, walletId: wallet.id })).rejects.toBeInstanceOf(InsufficientTokensError);
    await credit(db, { walletId: wallet.id, amount: 100, source: 'purchase' });
    const now = new Date();
    const [p1, p2] = await Promise.allSettled([
      purchaseTemplate(db, { marketplaceTemplateId: tpl.id, buyerId: buyer.id, walletId: wallet.id, now }),
      purchaseTemplate(db, { marketplaceTemplateId: tpl.id, buyerId: buyer.id, walletId: wallet.id, now }),
    ]);
    const ok = [p1, p2].filter((p) => p.status === 'fulfilled');
    expect(ok).toHaveLength(1);
    expect((await getBalance(db, wallet.id)).balance).toBe(80);
    const purchase = (ok[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof purchaseTemplate>>>).value;
    const pricing = await getTokenPricing(db);
    expect(purchase.purchase).toMatchObject({ priceTokens: 20, authorShareTokens: 14 });
    expect(purchase.earning).toMatchObject({ amountTokens: 14, amountRial: 14 * pricing.pricePerTokenRial, status: 'pending' });
    await expect(purchaseTemplate(db, { marketplaceTemplateId: tpl.id, buyerId: author.id, walletId: wallet.id })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await listPurchases(db, buyer.id)).map((p) => p.template.id)).toEqual([tpl.id]);

    // Earnings are held for 7 days; payouts need the minimum.
    expect(await earningsSummary(db, author.id, now)).toMatchObject({ pendingRial: 14 * pricing.pricePerTokenRial, availableRial: 0, sales: 1 });
    const later = addDays(now, 8);
    const summary = await earningsSummary(db, author.id, later);
    expect(summary.availableRial).toBe(14 * pricing.pricePerTokenRial);
    const validIban = 'IR062960000000100324200001';
    expect(isValidIranIban(validIban)).toBe(true);
    expect(isValidIranIban('IR062960000000100324200002')).toBe(false);
    await expect(requestPayout(db, { authorId: author.id, iban: 'IR00', accountHolder: 'طراح', now: later })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    if (summary.availableRial < summary.minPayoutRial) {
      await expect(requestPayout(db, { authorId: author.id, iban: validIban, accountHolder: 'طراح', now: later })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await setPricingConfig(db, { key: 'marketplace_min_payout_rial', value: 1000 });
    }
    const payout = await requestPayout(db, { authorId: author.id, iban: validIban, accountHolder: 'طراح', now: later });
    expect(payout).toMatchObject({ status: 'requested', amountRial: 14 * pricing.pricePerTokenRial });
    expect(await earningsSummary(db, author.id, later)).toMatchObject({ availableRial: 0, requestedRial: payout.amountRial });
    await expect(requestPayout(db, { authorId: author.id, iban: validIban, accountHolder: 'طراح', now: later })).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // Reject returns earnings; paid finalizes them.
    await processPayout(db, { id: payout.id, adminId: admin.id, action: 'rejected', note: 'شبا اشتباه' });
    expect((await earningsSummary(db, author.id, later)).availableRial).toBe(payout.amountRial);
    await expect(processPayout(db, { id: payout.id, adminId: admin.id, action: 'paid', bankReference: 'x' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const second = await requestPayout(db, { authorId: author.id, iban: validIban, accountHolder: 'طراح', now: later });
    await processPayout(db, { id: second.id, adminId: admin.id, action: 'approved' });
    await expect(processPayout(db, { id: second.id, adminId: admin.id, action: 'paid' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const paid = await processPayout(db, { id: second.id, adminId: admin.id, action: 'paid', bankReference: 'PAYA-123' });
    expect(paid).toMatchObject({ status: 'paid', bankReference: 'PAYA-123' });
    expect(await earningsSummary(db, author.id, later)).toMatchObject({ paidRial: payout.amountRial, availableRial: 0, requestedRial: 0 });
    expect((await listPayouts(db, { authorId: author.id })).length).toBe(2);

    await archiveTemplate(db, { id: tpl.id, actorId: author.id, isAdmin: false });
    expect((await listMarketplace(db)).items.map((r) => r.id)).not.toContain(tpl.id);
  });

  it('free templates can be claimed without tokens and give no earnings', async () => {
    const author = await createUser(db);
    const admin = await createUser(db, { role: 'admin' });
    const buyer = await createUser(db);
    const tpl = await submitTemplate(db, { authorId: author.id, slug: 'free-one', meta: META, priceTokens: 0, sourceHtml: '<div></div>' });
    await approveTemplate(db, { id: tpl.id, adminId: admin.id });
    const wallet = await getOrCreateWallet(db, { type: 'user', userId: buyer.id });
    const r = await purchaseTemplate(db, { marketplaceTemplateId: tpl.id, buyerId: buyer.id, walletId: wallet.id });
    expect(r.earning).toBeNull();
    expect(r.purchase.priceTokens).toBe(0);
    await expect(submitTemplate(db, { authorId: author.id, slug: 'bad-price', meta: META, priceTokens: -1, sourceHtml: 'x' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(submitTemplate(db, { authorId: author.id, slug: 'no-source', meta: META, priceTokens: 1 })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
