import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, type Database } from '@tadvingari/db';
import type { TestDatabase } from '@tadvingari/db/testing';
import { jalaliToDate, packagePriceRial } from '@tadvingari/shared';
import {
  auditWallet,
  computeVat,
  finalizePayment,
  getBalance,
  getEffectivePlan,
  getOrCreateWallet,
  getTokenPricing,
  issueInvoice,
  listInvoices,
  listPayments,
  MockGateway,
  numberToWordsFa,
  onPaymentSucceeded,
  renderInvoiceHtml,
  setInvoiceBuyer,
  splitVatInclusive,
  startPackageCheckout,
  startSubscriptionCheckout,
  type PaymentSucceededEvent,
} from '../src/index';
import { createBillingTestDb, createUser } from './helpers';

let t: TestDatabase;
let db: Database;
const gateway = new MockGateway({ payPageUrl: 'http://api.test/v1/payments/mock/pay' });
const seller = { legalName: 'تدوین‌گر', nationalId: '14001234567', economicCode: '411111111111', address: 'تهران', postalCode: '1234567890' };
const finalizeOpts = { seller, vatPercent: 10 };
const ctxBase = { callbackUrl: 'http://api.test/v1/payments/callback', vatPercent: 10 };

beforeAll(async () => {
  t = await createBillingTestDb('payments', true);
  db = t.db;
});
afterAll(async () => {
  await t?.drop();
});

describe('VAT and amounts', () => {
  it('computes 10% VAT rounded to whole Rial and splits inclusive totals', () => {
    expect(computeVat(1_000_000, 10)).toEqual({ subtotalRial: 1_000_000, vatPercent: 10, vatRial: 100_000, totalRial: 1_100_000 });
    expect(computeVat(12_345, 10)).toEqual({ subtotalRial: 12_345, vatPercent: 10, vatRial: 1_235, totalRial: 13_580 });
    expect(computeVat(1_000, 9.5).vatRial).toBe(95);
    expect(computeVat(500, 0).totalRial).toBe(500);
    const split = splitVatInclusive(1_100_000, 10);
    expect(split).toEqual({ subtotalRial: 1_000_000, vatPercent: 10, vatRial: 100_000, totalRial: 1_100_000 });
    const odd = splitVatInclusive(13_581, 10);
    expect(odd.subtotalRial + odd.vatRial).toBe(13_581);
    expect(() => computeVat(-1, 10)).toThrow();
    expect(() => computeVat(10, 120)).toThrow();
  });

  it('spells amounts in Persian', () => {
    expect(numberToWordsFa(0)).toBe('صفر');
    expect(numberToWordsFa(15)).toBe('پانزده');
    expect(numberToWordsFa(121)).toBe('یکصد و بیست و یک');
    expect(numberToWordsFa(1_250_000)).toBe('یک میلیون و دویست و پنجاه هزار');
    expect(numberToWordsFa(2_000_000_005)).toBe('دو میلیارد و پنج');
  });
});

describe('token package purchase', () => {
  it('checkout → callback credits tokens once, issues an invoice, fires the hook once', async () => {
    const u = await createUser(db, { name: 'سارا محمدی' });
    const events: PaymentSucceededEvent[] = [];
    const off = onPaymentSucceeded((e) => {
      events.push(e);
    });
    const failingOff = onPaymentSucceeded(() => {
      throw new Error('hook boom');
    });
    const hookErrors: unknown[] = [];

    const pricing = await getTokenPricing(db);
    const start = await startPackageCheckout(db, gateway, { ...ctxBase, userId: u.id, packageId: 'creator' });
    const expectedSubtotal = packagePriceRial({ tokens: 150, discountPercent: 5 }, pricing.pricePerTokenRial);
    expect(start.subtotalRial).toBe(expectedSubtotal);
    expect(start.amountRial).toBe(computeVat(expectedSubtotal, 10).totalRial);
    expect(start.redirectUrl).toContain(`authority=${start.authority}`);

    const opts = { ...finalizeOpts, onHookError: (e: unknown) => hookErrors.push(e) };
    const results = await Promise.all([
      finalizePayment(db, gateway, { authority: start.authority, callbackQuery: { Authority: start.authority, Status: 'OK' } }, opts),
      finalizePayment(db, gateway, { authority: start.authority, callbackQuery: { Authority: start.authority, Status: 'OK' } }, opts),
      finalizePayment(db, gateway, { authority: start.authority, callbackQuery: { Authority: start.authority, Status: 'OK' } }, opts),
    ]);
    const again = await finalizePayment(db, gateway, { authority: start.authority, callbackQuery: { Status: 'OK' } }, opts);
    off();
    failingOff();

    expect(results.filter((r) => r.status === 'paid')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'already_paid')).toHaveLength(2);
    expect(again.status).toBe('already_paid');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ userId: u.id, purpose: 'token_package', amountRial: start.amountRial });
    expect(hookErrors).toHaveLength(1);

    const wallet = await getOrCreateWallet(db, { type: 'user', userId: u.id });
    const bal = await getBalance(db, wallet.id);
    expect(bal).toMatchObject({ balance: 150, bySource: { purchase: 150 } });
    expect(bal.nextExpiry).not.toBeNull();
    expect((await auditWallet(db, wallet.id)).ok).toBe(true);

    const paid = results.find((r) => r.status === 'paid')!;
    expect(paid.payment).toMatchObject({ status: 'paid', refId: expect.any(String), cardPanMasked: '603799******1234' });
    expect(paid.invoice).toMatchObject({ subtotalRial: start.subtotalRial, vatRial: start.vatRial, totalRial: start.amountRial, buyerName: 'سارا محمدی' });
    for (const r of [...results, again]) expect(r.invoice?.id).toBe(paid.invoice!.id);
    const pays = await listPayments(db, { userId: u.id });
    expect(pays).toHaveLength(1);
    expect(pays[0]!.invoiceId).toBe(paid.invoice!.id);
  });

  it('a canceled payment (Status=NOK) credits nothing and cannot be paid later', async () => {
    const u = await createUser(db);
    const start = await startPackageCheckout(db, gateway, { ...ctxBase, userId: u.id, packageId: 'starter' });
    const r = await finalizePayment(db, gateway, { authority: start.authority, callbackQuery: { Status: 'NOK' } }, finalizeOpts);
    expect(r.status).toBe('canceled');
    const later = await finalizePayment(db, gateway, { authority: start.authority, callbackQuery: { Status: 'OK' } }, finalizeOpts);
    expect(later.status).toBe('not_pending');
    const wallet = await getOrCreateWallet(db, { type: 'user', userId: u.id });
    expect((await getBalance(db, wallet.id)).balance).toBe(0);
    expect(r.invoice).toBeNull();
  });

  it('unknown authority / package → NOT_FOUND', async () => {
    const u = await createUser(db);
    await expect(finalizePayment(db, gateway, { authority: 'MOCKNOPE' }, finalizeOpts)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(startPackageCheckout(db, gateway, { ...ctxBase, userId: u.id, packageId: 'nope' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('subscription purchase', () => {
  it('activates the plan and grants subscription tokens on verify', async () => {
    const u = await createUser(db);
    const start = await startSubscriptionCheckout(db, gateway, { ...ctxBase, userId: u.id, planId: 'pro', period: 'monthly' });
    expect(start.subtotalRial).toBe(2_990_000);
    expect(start.amountRial).toBe(3_289_000);
    const r = await finalizePayment(db, gateway, { authority: start.authority, callbackQuery: { Status: 'OK' } }, finalizeOpts);
    expect(r.status).toBe('paid');
    expect((await getEffectivePlan(db, { userId: u.id })).plan).toBe('pro');
    const wallet = await getOrCreateWallet(db, { type: 'user', userId: u.id });
    expect((await getBalance(db, wallet.id)).balance).toBe(200);
    expect(r.invoice!.items[0]!.descriptionFa).toContain('حرفه‌ای');
  });
});

describe('invoices', () => {
  async function paidPayment(userId: string, amountRial: number, paidAt: Date): Promise<string> {
    const [p] = await db
      .insert(schema.payments)
      .values({ userId, purpose: 'token_package', gateway: 'mock', authority: `MOCKX${crypto.randomUUID()}`, amountRial, status: 'paid', paidAt, descriptionFa: 'بستهٔ آزمایشی' })
      .returning();
    return p!.id;
  }

  it('numbers are sequential and gap-free per Jalali year, even concurrently', async () => {
    const u = await createUser(db);
    const in1410 = jalaliToDate(1410, 5, 1, 12);
    const ids = await Promise.all(Array.from({ length: 12 }, () => paidPayment(u.id, 1_100_000, in1410)));
    const invoices = await Promise.all(ids.map((paymentId) => issueInvoice(db, { paymentId, seller, vatPercent: 10 })));
    const seqs = invoices.map((i) => i.seq).sort((a, b) => a - b);
    expect(seqs).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(invoices.every((i) => i.fiscalYear === 1410 && i.number === `1410-${String(i.seq).padStart(6, '0')}`)).toBe(true);
    // Idempotent per payment
    const again = await issueInvoice(db, { paymentId: ids[0]!, seller, vatPercent: 10 });
    expect(again.id).toBe(invoices.find((i) => i.paymentId === ids[0])!.id);
    // New year restarts at 1
    const in1411 = await issueInvoice(db, { paymentId: await paidPayment(u.id, 1_100_000, jalaliToDate(1411, 1, 1, 0, 30)), seller, vatPercent: 10 });
    expect(in1411.number).toBe('1411-000001');
    // VAT split of a total without breakdown
    expect(again).toMatchObject({ subtotalRial: 1_000_000, vatRial: 100_000, totalRial: 1_100_000, vatPercent: 10 });
  });

  it('refuses unpaid payments and fills buyer info once', async () => {
    const u = await createUser(db);
    const [pending] = await db
      .insert(schema.payments)
      .values({ userId: u.id, purpose: 'token_package', gateway: 'mock', amountRial: 10_000, status: 'pending' })
      .returning();
    await expect(issueInvoice(db, { paymentId: pending!.id, seller, vatPercent: 10 })).rejects.toMatchObject({ code: 'CONFLICT' });

    const inv = await issueInvoice(db, { paymentId: await paidPayment(u.id, 550_000, new Date()), seller, vatPercent: 10 });
    const updated = await setInvoiceBuyer(db, inv.id, {
      buyerType: 'company',
      name: 'شرکت نمونه',
      nationalId: '10101234567',
      economicCode: '411122223333',
      postalCode: '1234567890',
      address: 'تهران، خیابان آزادی',
    });
    expect(updated).toMatchObject({ buyerType: 'company', buyerName: 'شرکت نمونه', buyerNationalId: '10101234567' });
    await expect(setInvoiceBuyer(db, inv.id, { buyerType: 'individual', name: 'دیگری' })).rejects.toMatchObject({ code: 'CONFLICT' });
    const list = await listInvoices(db, { userId: u.id });
    expect(list.map((i) => i.id)).toContain(inv.id);
  });

  it('renders printable RTL HTML with Jalali date, VAT line and escaped content', async () => {
    const u = await createUser(db, { name: '<script>alert(1)</script>' });
    const issuedAt = jalaliToDate(1405, 10, 12, 14, 30);
    const inv = await issueInvoice(db, { paymentId: await paidPayment(u.id, 1_100_000, issuedAt), seller, vatPercent: 10, issuedAt });
    const html = renderInvoiceHtml(inv);
    expect(html).toContain('<html lang="fa" dir="rtl">');
    expect(html).toContain('۱۴۰۵/۱۰/۱۲');
    expect(html).toContain('۱۰٪');
    expect(html).toContain('۱٬۱۰۰٬۰۰۰');
    expect(html).toContain('۱۰۰٬۰۰۰');
    expect(html).toContain('یک میلیون و یکصد هزار ریال');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>alert');
    expect(html).not.toMatch(/https?:\/\//);
    const [p] = await db.select().from(schema.payments).where(eq(schema.payments.id, inv.paymentId!));
    expect(p!.invoiceId).toBe(inv.id);
  });
});
