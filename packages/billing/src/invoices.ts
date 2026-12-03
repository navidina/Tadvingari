import { and, desc, eq, invoiceCounters, invoices, lt, or, payments, sql, users, type DbOrTx, type InvoiceItem } from '@tadvingari/db';
import { AppError, dateToJalali, formatJalali, formatNumber, toPersianDigits, type InvoiceBuyer, type InvoiceDto } from '@tadvingari/shared';
import type { IssueInvoiceInput, SellerInfo, VatBreakdown } from './types';

export type InvoiceRow = typeof invoices.$inferSelect;

/*
 * Official invoices (فاکتور رسمی): gap-free sequential numbers per Jalali (fiscal) year in the form
 * `<jalaliYear>-<seq padded to 6>`, VAT line (rate stored per invoice), buyer legal info and a
 * printable RTL HTML rendering.
 */

/** VAT on a subtotal (prices exclude VAT), rounded to whole Rial. */
export function computeVat(subtotalRial: number, vatPercent: number): VatBreakdown {
  if (!Number.isInteger(subtotalRial) || subtotalRial < 0) throw new RangeError('subtotalRial must be a non-negative integer');
  if (!Number.isFinite(vatPercent) || vatPercent < 0 || vatPercent > 100) throw new RangeError('vatPercent must be within 0..100');
  const vatRial = Math.round((subtotalRial * Math.round(vatPercent * 100)) / 10_000);
  return { subtotalRial, vatPercent, vatRial, totalRial: subtotalRial + vatRial };
}

/** Split a VAT-inclusive total into subtotal + VAT (VAT = total − subtotal so the parts always add up). */
export function splitVatInclusive(totalRial: number, vatPercent: number): VatBreakdown {
  const subtotalRial = Math.round((totalRial * 10_000) / (10_000 + Math.round(vatPercent * 100)));
  return { subtotalRial, vatPercent, vatRial: totalRial - subtotalRial, totalRial };
}

/** `1405-000042` */
export function formatInvoiceNumber(fiscalYear: number, seq: number): string {
  return `${fiscalYear}-${String(seq).padStart(6, '0')}`;
}

// ---------------------------------------------------------------------------------------------
// Persian number to words (for "مبلغ به حروف")
// ---------------------------------------------------------------------------------------------

const ONES = ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'];
const TEENS = ['ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده'];
const TENS = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'];
const HUNDREDS = ['', 'یکصد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد'];
const SCALES = ['', 'هزار', 'میلیون', 'میلیارد', 'هزار میلیارد', 'میلیون میلیارد'];

function threeDigitsFa(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(HUNDREDS[h]!);
  if (rest >= 10 && rest < 20) parts.push(TEENS[rest - 10]!);
  else {
    const t = Math.floor(rest / 10);
    const o = rest % 10;
    if (t) parts.push(TENS[t]!);
    if (o) parts.push(ONES[o]!);
  }
  return parts.join(' و ');
}

/** 1250000 → "یک میلیون و دویست و پنجاه هزار". */
export function numberToWordsFa(value: number): string {
  if (!Number.isFinite(value)) throw new RangeError('value must be finite');
  const n = Math.trunc(Math.abs(value));
  if (n === 0) return 'صفر';
  const groups: number[] = [];
  let rest = n;
  while (rest > 0) {
    groups.push(rest % 1000);
    rest = Math.floor(rest / 1000);
  }
  if (groups.length > SCALES.length) throw new RangeError('value too large');
  const words: string[] = [];
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const g = groups[i]!;
    if (!g) continue;
    words.push(i === 0 ? threeDigitsFa(g) : `${threeDigitsFa(g)} ${SCALES[i]}`);
  }
  return `${value < 0 ? 'منفی ' : ''}${words.join(' و ')}`;
}

// ---------------------------------------------------------------------------------------------
// Issue / query
// ---------------------------------------------------------------------------------------------

interface PaymentMetaVat {
  subtotalRial?: number;
  vatPercent?: number;
  vatRial?: number;
  buyer?: InvoiceBuyer;
  itemDescriptionFa?: string;
  quantity?: number;
}

/** Issue a gap-free sequentially numbered invoice for a paid payment (idempotent per payment). */
export async function issueInvoice(db: DbOrTx, input: IssueInvoiceInput): Promise<InvoiceRow> {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(invoices).where(eq(invoices.paymentId, input.paymentId));
    if (existing) return existing;
    const [payment] = await tx.select().from(payments).where(eq(payments.id, input.paymentId)).for('update');
    if (!payment) throw new AppError('NOT_FOUND', { messageFa: 'پرداخت پیدا نشد.' });
    if (payment.status !== 'paid') throw new AppError('CONFLICT', { messageFa: 'برای پرداخت ناموفق فاکتور صادر نمی‌شود.', details: { status: payment.status } });
    // Re-check under the payment lock (a concurrent issuer may have won).
    const [again] = await tx.select().from(invoices).where(eq(invoices.paymentId, input.paymentId));
    if (again) return again;

    const meta = (payment.meta ?? {}) as PaymentMetaVat;
    const vat =
      typeof meta.subtotalRial === 'number' && typeof meta.vatRial === 'number'
        ? { subtotalRial: meta.subtotalRial, vatPercent: meta.vatPercent ?? input.vatPercent, vatRial: meta.vatRial, totalRial: meta.subtotalRial + meta.vatRial }
        : splitVatInclusive(payment.amountRial, input.vatPercent);
    if (vat.totalRial !== payment.amountRial) {
      throw new AppError('INTERNAL', { message: `Invoice total ${vat.totalRial} differs from paid amount ${payment.amountRial}` });
    }
    const quantity = meta.quantity && meta.quantity > 0 ? meta.quantity : 1;
    const items: InvoiceItem[] = [
      {
        descriptionFa: meta.itemDescriptionFa ?? payment.descriptionFa ?? 'خدمات تدوین‌گر',
        quantity,
        unitPriceRial: Math.round(vat.subtotalRial / quantity),
        totalRial: vat.subtotalRial,
      },
    ];

    let buyer = input.buyer ?? meta.buyer ?? null;
    let buyerPhone: string | null = buyer?.phone ?? null;
    if (payment.userId) {
      const [u] = await tx.select({ name: users.name, phone: users.phone }).from(users).where(eq(users.id, payment.userId));
      buyerPhone ??= u?.phone ?? null;
      if (!buyer && u?.name) buyer = { buyerType: 'individual', name: u.name };
    }

    const issuedAt = input.issuedAt ?? payment.paidAt ?? new Date();
    const fiscalYear = dateToJalali(issuedAt).jy;
    // Row-locking upsert: the counter row stays locked until this transaction commits → gap-free.
    const [counter] = await tx
      .insert(invoiceCounters)
      .values({ fiscalYear, lastSeq: 1 })
      .onConflictDoUpdate({ target: invoiceCounters.fiscalYear, set: { lastSeq: sql`${invoiceCounters.lastSeq} + 1` } })
      .returning({ lastSeq: invoiceCounters.lastSeq });
    const seq = counter!.lastSeq;
    const seller: Record<string, string | null> = {
      legalName: input.seller.legalName,
      nationalId: input.seller.nationalId ?? null,
      economicCode: input.seller.economicCode ?? null,
      address: input.seller.address ?? null,
      postalCode: input.seller.postalCode ?? null,
      phone: input.seller.phone ?? null,
    };
    const [row] = await tx
      .insert(invoices)
      .values({
        number: formatInvoiceNumber(fiscalYear, seq),
        fiscalYear,
        seq,
        paymentId: payment.id,
        userId: payment.userId,
        teamId: payment.teamId,
        buyerType: buyer?.buyerType ?? 'individual',
        buyerName: buyer?.name ?? null,
        buyerNationalId: buyer?.nationalId ?? null,
        buyerEconomicCode: buyer?.economicCode ?? null,
        buyerPostalCode: buyer?.postalCode ?? null,
        buyerAddress: buyer?.address ?? null,
        buyerPhone,
        seller,
        items,
        subtotalRial: vat.subtotalRial,
        vatPercent: vat.vatPercent,
        vatRial: vat.vatRial,
        totalRial: vat.totalRial,
        issuedAt,
      })
      .returning();
    await tx.update(payments).set({ invoiceId: row!.id }).where(eq(payments.id, payment.id));
    return row!;
  });
}

/**
 * Complete the buyer's legal details on an invoice (e.g. a company asking for an official invoice
 * after paying). Allowed only while the invoice has no national ID / economic code yet.
 */
export async function setInvoiceBuyer(db: DbOrTx, invoiceId: string, buyer: InvoiceBuyer): Promise<InvoiceRow> {
  return db.transaction(async (tx) => {
    const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update');
    if (!inv) throw new AppError('NOT_FOUND', { messageFa: 'فاکتور پیدا نشد.' });
    if (inv.buyerNationalId || inv.buyerEconomicCode) {
      throw new AppError('CONFLICT', { messageFa: 'اطلاعات خریدار این فاکتور قبلاً ثبت شده و قابل تغییر نیست.' });
    }
    const [row] = await tx
      .update(invoices)
      .set({
        buyerType: buyer.buyerType,
        buyerName: buyer.name,
        buyerNationalId: buyer.nationalId ?? null,
        buyerEconomicCode: buyer.economicCode ?? null,
        buyerPostalCode: buyer.postalCode ?? null,
        buyerAddress: buyer.address ?? null,
        buyerPhone: buyer.phone ?? inv.buyerPhone,
      })
      .where(eq(invoices.id, invoiceId))
      .returning();
    return row!;
  });
}

export async function getInvoice(db: DbOrTx, id: string): Promise<InvoiceRow | null> {
  const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
  return row ?? null;
}

/** Invoices of a user (personal) or a team, newest first, keyset-paginated by (issuedAt, id). */
export async function listInvoices(
  db: DbOrTx,
  owner: { userId: string; teamId?: string | null },
  opts: { limit?: number; before?: { issuedAt: Date; id: string } } = {},
): Promise<InvoiceRow[]> {
  const ownerCond = owner.teamId ? eq(invoices.teamId, owner.teamId) : and(eq(invoices.userId, owner.userId), sql`${invoices.teamId} IS NULL`);
  const conds = [ownerCond!];
  if (opts.before) {
    conds.push(or(lt(invoices.issuedAt, opts.before.issuedAt), and(eq(invoices.issuedAt, opts.before.issuedAt), lt(invoices.id, opts.before.id)))!);
  }
  return db
    .select()
    .from(invoices)
    .where(and(...conds))
    .orderBy(desc(invoices.issuedAt), desc(invoices.id))
    .limit(Math.min(Math.max(opts.limit ?? 20, 1), 100));
}

export function buyerOf(inv: InvoiceRow): InvoiceBuyer | null {
  if (!inv.buyerName) return null;
  return {
    buyerType: inv.buyerType,
    name: inv.buyerName,
    ...(inv.buyerNationalId ? { nationalId: inv.buyerNationalId } : {}),
    ...(inv.buyerEconomicCode ? { economicCode: inv.buyerEconomicCode } : {}),
    ...(inv.buyerPostalCode ? { postalCode: inv.buyerPostalCode } : {}),
    ...(inv.buyerAddress ? { address: inv.buyerAddress } : {}),
    ...(inv.buyerPhone ? { phone: inv.buyerPhone } : {}),
  };
}

export function invoiceToDto(inv: InvoiceRow): InvoiceDto {
  return {
    id: inv.id,
    number: inv.number,
    paymentId: inv.paymentId,
    buyer: buyerOf(inv),
    subtotalRial: inv.subtotalRial,
    vatRial: inv.vatRial,
    totalRial: inv.totalRial,
    issuedAt: inv.issuedAt.toISOString(),
    items: inv.items,
  };
}

// ---------------------------------------------------------------------------------------------
// HTML rendering
// ---------------------------------------------------------------------------------------------

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const fa = (v: string | number | null | undefined): string => (v === null || v === undefined || v === '' ? '—' : escapeHtml(toPersianDigits(String(v))));
const rial = (n: number): string => formatNumber(n);

/** Printable A4 RTL HTML of an official invoice (self-contained: no external CSS, fonts or scripts). */
export function renderInvoiceHtml(inv: InvoiceRow, opts: { autoPrint?: boolean } = {}): string {
  const seller = inv.seller as unknown as SellerInfo & Record<string, string | null>;
  const buyerTypeFa = inv.buyerType === 'company' ? 'حقوقی' : 'حقیقی';
  const rows = inv.items
    .map(
      (it, i) => `<tr>
        <td>${fa(i + 1)}</td>
        <td class="desc">${escapeHtml(it.descriptionFa)}</td>
        <td>${fa(it.quantity)}</td>
        <td class="num">${rial(it.unitPriceRial)}</td>
        <td class="num">${rial(it.totalRial)}</td>
      </tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>فاکتور ${fa(inv.number)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f4f4f5; color: #18181b; font-family: Vazirmatn, Vazir, Tahoma, "Segoe UI", sans-serif; font-size: 13px; line-height: 1.7; }
  .page { max-width: 210mm; margin: 16px auto; background: #fff; padding: 14mm 12mm; border: 1px solid #e4e4e7; }
  header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #18181b; padding-bottom: 8px; margin-bottom: 12px; }
  h1 { font-size: 18px; margin: 0; }
  .meta { text-align: left; direction: rtl; }
  .meta div { white-space: nowrap; }
  section { border: 1px solid #a1a1aa; margin-bottom: 10px; }
  section h2 { margin: 0; font-size: 13px; background: #f4f4f5; padding: 4px 8px; border-bottom: 1px solid #a1a1aa; }
  .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2px 12px; padding: 6px 8px; }
  .grid .wide { grid-column: 1 / -1; }
  .label { color: #52525b; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #a1a1aa; padding: 4px 6px; text-align: center; }
  th { background: #f4f4f5; font-weight: 600; }
  td.desc { text-align: right; }
  td.num { direction: ltr; text-align: left; font-variant-numeric: tabular-nums; }
  tfoot td { font-weight: 600; }
  .words { padding: 6px 8px; border: 1px solid #a1a1aa; border-top: 0; }
  .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 28px; text-align: center; color: #52525b; }
  .sign div { border-top: 1px dashed #a1a1aa; padding-top: 6px; }
  .actions { text-align: center; margin: 12px; }
  .actions button { font: inherit; padding: 6px 18px; cursor: pointer; }
  @media print { body { background: #fff; } .page { margin: 0; border: 0; padding: 8mm; } .actions { display: none; } }
  @page { size: A4; margin: 8mm; }
</style>
</head>
<body>
<div class="actions"><button type="button" onclick="window.print()">چاپ فاکتور</button></div>
<main class="page">
  <header>
    <div>
      <h1>صورتحساب فروش کالا و خدمات</h1>
      <div>${escapeHtml(seller.legalName ?? '')}</div>
    </div>
    <div class="meta">
      <div><span class="label">شمارهٔ فاکتور:</span> ${fa(inv.number)}</div>
      <div><span class="label">تاریخ صدور:</span> ${formatJalali(inv.issuedAt, 'YYYY/MM/DD')}</div>
      <div><span class="label">ساعت:</span> ${formatJalali(inv.issuedAt, 'HH:mm')}</div>
    </div>
  </header>

  <section>
    <h2>مشخصات فروشنده</h2>
    <div class="grid">
      <div><span class="label">نام:</span> ${fa(seller.legalName)}</div>
      <div><span class="label">شناسهٔ ملی:</span> ${fa(seller.nationalId)}</div>
      <div><span class="label">کد اقتصادی:</span> ${fa(seller.economicCode)}</div>
      <div><span class="label">کد پستی:</span> ${fa(seller.postalCode)}</div>
      <div><span class="label">تلفن:</span> ${fa(seller.phone)}</div>
      <div class="wide"><span class="label">نشانی:</span> ${fa(seller.address)}</div>
    </div>
  </section>

  <section>
    <h2>مشخصات خریدار</h2>
    <div class="grid">
      <div><span class="label">نام:</span> ${fa(inv.buyerName)}</div>
      <div><span class="label">نوع:</span> ${buyerTypeFa}</div>
      <div><span class="label">${inv.buyerType === 'company' ? 'شناسهٔ ملی' : 'کد ملی'}:</span> ${fa(inv.buyerNationalId)}</div>
      <div><span class="label">کد اقتصادی:</span> ${fa(inv.buyerEconomicCode)}</div>
      <div><span class="label">کد پستی:</span> ${fa(inv.buyerPostalCode)}</div>
      <div><span class="label">تلفن:</span> ${fa(inv.buyerPhone)}</div>
      <div class="wide"><span class="label">نشانی:</span> ${fa(inv.buyerAddress)}</div>
    </div>
  </section>

  <table>
    <thead>
      <tr><th>ردیف</th><th>شرح کالا یا خدمات</th><th>تعداد</th><th>مبلغ واحد (ریال)</th><th>مبلغ کل (ریال)</th></tr>
    </thead>
    <tbody>${rows}</tbody>
    <tfoot>
      <tr><td colspan="4">جمع مبلغ پیش از مالیات</td><td class="num">${rial(inv.subtotalRial)}</td></tr>
      <tr><td colspan="4">مالیات و عوارض ارزش افزوده (${fa(inv.vatPercent)}٪)</td><td class="num">${rial(inv.vatRial)}</td></tr>
      <tr><td colspan="4">مبلغ قابل پرداخت</td><td class="num">${rial(inv.totalRial)}</td></tr>
    </tfoot>
  </table>
  <div class="words"><span class="label">مبلغ به حروف:</span> ${numberToWordsFa(inv.totalRial)} ریال</div>

  <div class="sign"><div>مهر و امضای فروشنده</div><div>مهر و امضای خریدار</div></div>
</main>
${opts.autoPrint ? '<script>window.addEventListener("load",function(){window.print()})</script>' : ''}
</body>
</html>`;
}
