import {
  and,
  asc,
  authorEarnings,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  lte,
  marketplaceTemplates,
  or,
  payoutRequests,
  sql,
  templatePurchases,
  tokenLots,
  type DbOrTx,
} from '@tadvingari/db';
import { AppError, formatRial, normalizePersian, type TemplateMeta } from '@tadvingari/shared';
import { getConfigNumber, getTokenPricing, PRICING_KEYS } from './pricing';
import { addDays } from './time';
import { debit } from './wallet';

/*
 * Template marketplace: designers submit template packages → admin review queue → approved
 * listings bought with tokens. Each sale credits the author `price × share%` tokens' worth of Rial
 * (at the token price of the sale) as an earning that becomes payable after a hold period; authors
 * request payouts to an IBAN (شبا) which admins approve/reject/mark paid.
 */

export type MarketplaceTemplateRow = typeof marketplaceTemplates.$inferSelect;
export type TemplatePurchaseRow = typeof templatePurchases.$inferSelect;
export type AuthorEarningRow = typeof authorEarnings.$inferSelect;
export type PayoutRequestRow = typeof payoutRequests.$inferSelect;

export const DEFAULT_AUTHOR_SHARE_PERCENT = 70;
export const DEFAULT_EARNING_HOLD_DAYS = 7;
export const DEFAULT_MIN_PAYOUT_RIAL = 5_000_000;
export const MAX_TEMPLATE_PRICE_TOKENS = 1_000;

/** Registry id of a marketplace template: `mp.<slug>`. */
export function marketplaceTemplateId(slug: string): string {
  return `mp.${slug}`;
}

export interface SubmitTemplateInput {
  authorId: string;
  slug: string;
  meta: Omit<TemplateMeta, 'id'>;
  priceTokens: number;
  sourceHtml?: string | null;
  packageAssetId?: string | null;
  previewAssetId?: string | null;
  now?: Date;
}

function assertPrice(priceTokens: number): void {
  if (!Number.isInteger(priceTokens) || priceTokens < 0 || priceTokens > MAX_TEMPLATE_PRICE_TOKENS) {
    throw new AppError('VALIDATION_ERROR', { messageFa: 'قیمت قالب باید عددی صحیح بین ۰ تا ۱۰۰۰ توکن باشد.', details: { field: 'priceTokens' } });
  }
}

/** Submit a new template package for review (status `review`). */
export async function submitTemplate(db: DbOrTx, input: SubmitTemplateInput): Promise<MarketplaceTemplateRow> {
  assertPrice(input.priceTokens);
  if (!input.sourceHtml && !input.packageAssetId) {
    throw new AppError('VALIDATION_ERROR', { messageFa: 'فایل یا کد قالب ارسال نشده است.', details: { field: 'sourceHtml' } });
  }
  const templateId = marketplaceTemplateId(input.slug);
  const share = await getConfigNumber(db, PRICING_KEYS.marketplaceAuthorShare, DEFAULT_AUTHOR_SHARE_PERCENT);
  const rows = await db
    .insert(marketplaceTemplates)
    .values({
      authorId: input.authorId,
      templateId,
      meta: { ...input.meta, id: templateId } as TemplateMeta,
      sourceHtml: input.sourceHtml ?? null,
      packageAssetId: input.packageAssetId ?? null,
      previewAssetId: input.previewAssetId ?? null,
      priceTokens: input.priceTokens,
      authorSharePercent: Math.min(100, Math.max(0, share)),
      status: 'review',
      ...(input.now ? { createdAt: input.now } : {}),
    })
    .onConflictDoNothing()
    .returning();
  if (!rows[0]) throw new AppError('ALREADY_EXISTS', { messageFa: 'قالبی با این شناسه قبلاً ثبت شده است.' });
  return rows[0];
}

/** Edit a draft/rejected template (by its author) and send it back to review. */
export async function resubmitTemplate(
  db: DbOrTx,
  input: { id: string; authorId: string; meta?: Omit<TemplateMeta, 'id'>; priceTokens?: number; sourceHtml?: string | null; packageAssetId?: string | null; previewAssetId?: string | null },
): Promise<MarketplaceTemplateRow> {
  if (input.priceTokens !== undefined) assertPrice(input.priceTokens);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(marketplaceTemplates).where(eq(marketplaceTemplates.id, input.id)).for('update');
    if (!row || row.authorId !== input.authorId) throw new AppError('NOT_FOUND', { messageFa: 'قالب پیدا نشد.' });
    if (row.status !== 'draft' && row.status !== 'rejected') {
      throw new AppError('CONFLICT', { messageFa: 'فقط قالب‌های پیش‌نویس یا ردشده را می‌توان دوباره ارسال کرد.' });
    }
    const [updated] = await tx
      .update(marketplaceTemplates)
      .set({
        status: 'review',
        rejectionReason: null,
        ...(input.meta ? { meta: { ...input.meta, id: row.templateId } as TemplateMeta } : {}),
        ...(input.priceTokens !== undefined ? { priceTokens: input.priceTokens } : {}),
        ...(input.sourceHtml !== undefined ? { sourceHtml: input.sourceHtml } : {}),
        ...(input.packageAssetId !== undefined ? { packageAssetId: input.packageAssetId } : {}),
        ...(input.previewAssetId !== undefined ? { previewAssetId: input.previewAssetId } : {}),
      })
      .where(eq(marketplaceTemplates.id, row.id))
      .returning();
    return updated!;
  });
}

export async function getMarketplaceTemplate(db: DbOrTx, id: string): Promise<MarketplaceTemplateRow | null> {
  const [row] = await db.select().from(marketplaceTemplates).where(eq(marketplaceTemplates.id, id));
  return row ?? null;
}

export async function listReviewQueue(db: DbOrTx): Promise<MarketplaceTemplateRow[]> {
  return db.select().from(marketplaceTemplates).where(eq(marketplaceTemplates.status, 'review')).orderBy(asc(marketplaceTemplates.updatedAt));
}

export async function listAuthorTemplates(db: DbOrTx, authorId: string): Promise<MarketplaceTemplateRow[]> {
  return db.select().from(marketplaceTemplates).where(eq(marketplaceTemplates.authorId, authorId)).orderBy(desc(marketplaceTemplates.createdAt));
}

async function review(db: DbOrTx, id: string, adminId: string, next: 'approved' | 'rejected', reason: string | null, now: Date): Promise<MarketplaceTemplateRow> {
  const [row] = await db
    .update(marketplaceTemplates)
    .set({
      status: next,
      reviewedById: adminId,
      rejectionReason: next === 'rejected' ? reason : null,
      ...(next === 'approved' ? { publishedAt: now } : {}),
    })
    .where(and(eq(marketplaceTemplates.id, id), eq(marketplaceTemplates.status, 'review')))
    .returning();
  if (!row) {
    const exists = await getMarketplaceTemplate(db, id);
    if (!exists) throw new AppError('NOT_FOUND', { messageFa: 'قالب پیدا نشد.' });
    throw new AppError('CONFLICT', { messageFa: 'این قالب در صف بررسی نیست.', details: { status: exists.status } });
  }
  return row;
}

export function approveTemplate(db: DbOrTx, input: { id: string; adminId: string; now?: Date }): Promise<MarketplaceTemplateRow> {
  return review(db, input.id, input.adminId, 'approved', null, input.now ?? new Date());
}

export function rejectTemplate(db: DbOrTx, input: { id: string; adminId: string; reason: string; now?: Date }): Promise<MarketplaceTemplateRow> {
  if (!input.reason.trim()) throw new AppError('VALIDATION_ERROR', { messageFa: 'دلیل رد قالب را بنویسید.' });
  return review(db, input.id, input.adminId, 'rejected', input.reason.trim(), input.now ?? new Date());
}

/** Take a template off the market (author or admin). Past buyers keep access. */
export async function archiveTemplate(db: DbOrTx, input: { id: string; actorId: string; isAdmin: boolean }): Promise<MarketplaceTemplateRow> {
  const [row] = await db
    .update(marketplaceTemplates)
    .set({ status: 'archived' })
    .where(and(eq(marketplaceTemplates.id, input.id), input.isAdmin ? undefined : eq(marketplaceTemplates.authorId, input.actorId)))
    .returning();
  if (!row) throw new AppError('NOT_FOUND', { messageFa: 'قالب پیدا نشد.' });
  return row;
}

export interface ListingQuery {
  q?: string;
  category?: string;
  kind?: string;
  limit?: number;
  offset?: number;
}

/** Approved listings, best sellers first. */
export async function listMarketplace(db: DbOrTx, query: ListingQuery = {}): Promise<{ items: MarketplaceTemplateRow[]; total: number }> {
  const conds = [eq(marketplaceTemplates.status, 'approved')];
  if (query.category) conds.push(sql`${marketplaceTemplates.meta}->>'category' = ${query.category}`);
  if (query.kind) conds.push(sql`${marketplaceTemplates.meta}->>'kind' = ${query.kind}`);
  if (query.q?.trim()) {
    const q = `%${normalizePersian(query.q.trim()).replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    conds.push(
      or(
        ilike(sql`${marketplaceTemplates.meta}->>'nameFa'`, q),
        ilike(sql`${marketplaceTemplates.meta}->>'descriptionFa'`, q),
        ilike(sql`(${marketplaceTemplates.meta}->'tags')::text`, q),
      )!,
    );
  }
  const where = and(...conds);
  const [count] = await db.select({ n: sql<number>`count(*)::int` }).from(marketplaceTemplates).where(where);
  const items = await db
    .select()
    .from(marketplaceTemplates)
    .where(where)
    .orderBy(desc(marketplaceTemplates.salesCount), desc(marketplaceTemplates.publishedAt))
    .limit(Math.min(Math.max(query.limit ?? 20, 1), 100))
    .offset(Math.max(query.offset ?? 0, 0));
  return { items, total: count?.n ?? 0 };
}

// ---------------------------------------------------------------------------------------------
// Purchases and earnings
// ---------------------------------------------------------------------------------------------

/** Lot sources bought with real money; only these fund marketplace author earnings. */
export const EARNING_LOT_SOURCES = ['purchase', 'subscription_grant'] as const;

/** Tokens of `allocations` that came from paid lots (purchases, paid subscription grants). */
async function paidPortion(tx: DbOrTx, allocations: { lotId: string; amount: number }[]): Promise<number> {
  const ids = [...new Set(allocations.map((a) => a.lotId))];
  if (ids.length === 0) return 0;
  const rows = await tx.select({ id: tokenLots.id, source: tokenLots.source }).from(tokenLots).where(inArray(tokenLots.id, ids));
  const paid = new Set(rows.filter((r) => (EARNING_LOT_SOURCES as readonly string[]).includes(r.source)).map((r) => r.id));
  return allocations.reduce((sum, a) => sum + (paid.has(a.lotId) ? a.amount : 0), 0);
}

export interface PurchaseResult {
  purchase: TemplatePurchaseRow;
  earning: AuthorEarningRow | null;
  balanceAfter: number | null;
}

/** Buy an approved template with tokens from `walletId` (personal or team wallet). */
export async function purchaseTemplate(
  db: DbOrTx,
  input: { marketplaceTemplateId: string; buyerId: string; teamId?: string | null; walletId: string; now?: Date },
): Promise<PurchaseResult> {
  const now = input.now ?? new Date();
  const pricing = await getTokenPricing(db);
  const holdDays = await getConfigNumber(db, PRICING_KEYS.marketplaceHoldDays, DEFAULT_EARNING_HOLD_DAYS);
  return db.transaction(async (tx) => {
    const [tpl] = await tx.select().from(marketplaceTemplates).where(eq(marketplaceTemplates.id, input.marketplaceTemplateId)).for('update');
    if (!tpl || tpl.status !== 'approved') throw new AppError('NOT_FOUND', { messageFa: 'این قالب در بازارچه موجود نیست.' });
    if (tpl.authorId === input.buyerId) throw new AppError('CONFLICT', { messageFa: 'نمی‌توانید قالب خودتان را بخرید.' });
    const [owned] = await tx
      .select({ id: templatePurchases.id })
      .from(templatePurchases)
      .where(and(eq(templatePurchases.marketplaceTemplateId, tpl.id), eq(templatePurchases.buyerId, input.buyerId)));
    if (owned) throw new AppError('ALREADY_EXISTS', { messageFa: 'این قالب را قبلاً خریده‌اید.' });

    let balanceAfter: number | null = null;
    // Only tokens somebody paid Rial for earn the author Rial: gift, referral and admin-adjust lots
    // (spent first, they expire soonest) would otherwise be laundered into IBAN payouts by sock
    // accounts.
    let paidTokens = 0;
    if (tpl.priceTokens > 0) {
      const d = await debit(tx, {
        walletId: input.walletId,
        amount: tpl.priceTokens,
        txType: 'settle',
        refType: 'template_purchase',
        refId: tpl.id,
        descriptionFa: `خرید قالب «${tpl.meta.nameFa}»`,
        createdById: input.buyerId,
        idempotencyKey: `template:${tpl.id}:${input.buyerId}`,
        now,
      });
      balanceAfter = d.balanceAfter;
      paidTokens = await paidPortion(tx, d.allocations);
    }
    const authorShareTokens = Math.floor((paidTokens * tpl.authorSharePercent) / 100);
    const [purchase] = await tx
      .insert(templatePurchases)
      .values({
        marketplaceTemplateId: tpl.id,
        buyerId: input.buyerId,
        teamId: input.teamId ?? null,
        walletId: input.walletId,
        priceTokens: tpl.priceTokens,
        authorShareTokens,
        createdAt: now,
      })
      .returning();
    let earning: AuthorEarningRow | null = null;
    if (authorShareTokens > 0) {
      const [e] = await tx
        .insert(authorEarnings)
        .values({
          authorId: tpl.authorId,
          purchaseId: purchase!.id,
          marketplaceTemplateId: tpl.id,
          amountTokens: authorShareTokens,
          amountRial: authorShareTokens * pricing.pricePerTokenRial,
          status: 'pending',
          availableAt: addDays(now, holdDays),
          createdAt: now,
        })
        .returning();
      earning = e!;
    }
    await tx
      .update(marketplaceTemplates)
      .set({ salesCount: sql`${marketplaceTemplates.salesCount} + 1`, revenueTokens: sql`${marketplaceTemplates.revenueTokens} + ${tpl.priceTokens}` })
      .where(eq(marketplaceTemplates.id, tpl.id));
    return { purchase: purchase!, earning, balanceAfter };
  });
}

export async function hasPurchased(db: DbOrTx, marketplaceTemplateId: string, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: templatePurchases.id })
    .from(templatePurchases)
    .where(and(eq(templatePurchases.marketplaceTemplateId, marketplaceTemplateId), eq(templatePurchases.buyerId, userId)));
  return Boolean(row);
}

export async function listPurchases(db: DbOrTx, userId: string): Promise<(TemplatePurchaseRow & { template: MarketplaceTemplateRow })[]> {
  const rows = await db
    .select({ purchase: templatePurchases, template: marketplaceTemplates })
    .from(templatePurchases)
    .innerJoin(marketplaceTemplates, eq(templatePurchases.marketplaceTemplateId, marketplaceTemplates.id))
    .where(eq(templatePurchases.buyerId, userId))
    .orderBy(desc(templatePurchases.createdAt));
  return rows.map((r) => ({ ...r.purchase, template: r.template }));
}

/** Move pending earnings whose hold period ended to `available`. */
export async function releaseHeldEarnings(db: DbOrTx, now: Date = new Date(), authorId?: string): Promise<number> {
  const rows = await db
    .update(authorEarnings)
    .set({ status: 'available' })
    .where(and(eq(authorEarnings.status, 'pending'), lte(authorEarnings.availableAt, now), authorId ? eq(authorEarnings.authorId, authorId) : undefined))
    .returning({ id: authorEarnings.id });
  return rows.length;
}

export interface EarningsSummary {
  pendingRial: number;
  availableRial: number;
  requestedRial: number;
  paidRial: number;
  totalTokens: number;
  sales: number;
  minPayoutRial: number;
}

export async function earningsSummary(db: DbOrTx, authorId: string, now: Date = new Date()): Promise<EarningsSummary> {
  await releaseHeldEarnings(db, now, authorId);
  const rows = await db.select().from(authorEarnings).where(eq(authorEarnings.authorId, authorId));
  const s: EarningsSummary = {
    pendingRial: 0,
    availableRial: 0,
    requestedRial: 0,
    paidRial: 0,
    totalTokens: 0,
    sales: rows.length,
    minPayoutRial: await getConfigNumber(db, PRICING_KEYS.marketplaceMinPayoutRial, DEFAULT_MIN_PAYOUT_RIAL),
  };
  for (const e of rows) {
    if (e.status === 'reversed') continue;
    s.totalTokens += e.amountTokens;
    if (e.status === 'pending') s.pendingRial += e.amountRial;
    else if (e.status === 'paid') s.paidRial += e.amountRial;
    else if (e.payoutRequestId) s.requestedRial += e.amountRial;
    else s.availableRial += e.amountRial;
  }
  return s;
}

/** Iranian IBAN (شبا): `IR` + 24 digits with a valid ISO 13616 mod-97 checksum. */
export function isValidIranIban(input: string): boolean {
  const iban = input.replace(/[\s-]/g, '').toUpperCase().replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  if (!/^IR\d{24}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const digits = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  return BigInt(digits) % 97n === 1n;
}

export function normalizeIban(input: string): string {
  return input.replace(/[\s-]/g, '').toUpperCase().replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
}

/** Request a payout of all available earnings to an IBAN. */
export async function requestPayout(db: DbOrTx, input: { authorId: string; iban: string; accountHolder: string; now?: Date }): Promise<PayoutRequestRow> {
  const now = input.now ?? new Date();
  const iban = normalizeIban(input.iban);
  if (!isValidIranIban(iban)) throw new AppError('VALIDATION_ERROR', { messageFa: 'شمارهٔ شبا معتبر نیست.', details: { field: 'iban' } });
  if (input.accountHolder.trim().length < 2) throw new AppError('VALIDATION_ERROR', { messageFa: 'نام صاحب حساب را وارد کنید.', details: { field: 'accountHolder' } });
  const minPayout = await getConfigNumber(db, PRICING_KEYS.marketplaceMinPayoutRial, DEFAULT_MIN_PAYOUT_RIAL);
  await releaseHeldEarnings(db, now, input.authorId);
  return db.transaction(async (tx) => {
    const available = await tx
      .select()
      .from(authorEarnings)
      .where(and(eq(authorEarnings.authorId, input.authorId), eq(authorEarnings.status, 'available'), isNull(authorEarnings.payoutRequestId)))
      .for('update');
    const total = available.reduce((s, e) => s + e.amountRial, 0);
    if (total < minPayout) {
      throw new AppError('BAD_REQUEST', {
        messageFa: `حداقل مبلغ قابل برداشت ${formatRial(minPayout)} است؛ درآمد قابل برداشت شما ${formatRial(total)} است.`,
        details: { availableRial: total, minPayoutRial: minPayout },
      });
    }
    const [payout] = await tx
      .insert(payoutRequests)
      .values({ authorId: input.authorId, amountRial: total, iban, accountHolder: input.accountHolder.trim(), status: 'requested', meta: { earningIds: available.map((e) => e.id) } })
      .returning();
    await tx
      .update(authorEarnings)
      .set({ payoutRequestId: payout!.id })
      .where(inArray(authorEarnings.id, available.map((e) => e.id)));
    return payout!;
  });
}

export async function listPayouts(db: DbOrTx, filter: { authorId?: string; status?: PayoutRequestRow['status'] } = {}): Promise<PayoutRequestRow[]> {
  return db
    .select()
    .from(payoutRequests)
    .where(and(filter.authorId ? eq(payoutRequests.authorId, filter.authorId) : undefined, filter.status ? eq(payoutRequests.status, filter.status) : undefined))
    .orderBy(desc(payoutRequests.createdAt));
}

const PAYOUT_TRANSITIONS: Record<PayoutRequestRow['status'], PayoutRequestRow['status'][]> = {
  requested: ['approved', 'rejected', 'paid'],
  approved: ['paid', 'rejected'],
  paid: [],
  rejected: [],
};

/** Admin decision on a payout. Rejected payouts return their earnings to `available`. */
export async function processPayout(
  db: DbOrTx,
  input: { id: string; adminId: string; action: 'approved' | 'rejected' | 'paid'; note?: string; bankReference?: string; now?: Date },
): Promise<PayoutRequestRow> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(payoutRequests).where(eq(payoutRequests.id, input.id)).for('update');
    if (!row) throw new AppError('NOT_FOUND', { messageFa: 'درخواست تسویه پیدا نشد.' });
    if (!PAYOUT_TRANSITIONS[row.status].includes(input.action)) {
      throw new AppError('CONFLICT', { messageFa: 'وضعیت این درخواست تسویه قابل تغییر نیست.', details: { status: row.status } });
    }
    if (input.action === 'paid' && !input.bankReference) {
      throw new AppError('VALIDATION_ERROR', { messageFa: 'شمارهٔ پیگیری بانکی را وارد کنید.', details: { field: 'bankReference' } });
    }
    const [updated] = await tx
      .update(payoutRequests)
      .set({
        status: input.action,
        adminNote: input.note ?? row.adminNote,
        processedById: input.adminId,
        processedAt: now,
        ...(input.bankReference ? { bankReference: input.bankReference } : {}),
      })
      .where(eq(payoutRequests.id, row.id))
      .returning();
    if (input.action === 'rejected') {
      await tx.update(authorEarnings).set({ payoutRequestId: null }).where(eq(authorEarnings.payoutRequestId, row.id));
    } else if (input.action === 'paid') {
      await tx.update(authorEarnings).set({ status: 'paid' }).where(eq(authorEarnings.payoutRequestId, row.id));
    }
    return updated!;
  });
}
