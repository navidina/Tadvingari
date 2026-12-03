'use client';

/* Printable official invoice (صورتحساب فروش کالا و خدمات) — the shell chrome hides on print. */
import Link from 'next/link';
import { useState } from 'react';
import { toPersianDigits, type InvoiceBuyer } from '@tadvingari/shared';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis } from '@/components/account/workspace';
import { LegalInfoForm } from '@/components/billing/legal-form';
import { numberToWordsFa } from '@/components/billing/words';
import { faDate, faNum, tomanNumber } from '@/components/ui/format';
import { IconArrowLeft, IconPrinter } from '@/components/ui/icons';
import { Modal, useFeedback } from '@/components/ui/overlay';
import { Alert, Button, Skeleton } from '@/components/ui/primitives';
import type { InvoiceSeller } from '@/lib/api/billing';

function Party({ title, rows }: { title: string; rows: [string, string | undefined | null][] }) {
  return (
    <div className="rounded-lg border border-slate-300 p-3 text-sm print:border-slate-400">
      <p className="mb-2 font-black">{title}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-slate-500">{k}</dt>
              <dd className="font-medium">{toPersianDigits(v ?? '')}</dd>
            </div>
          ))}
      </dl>
    </div>
  );
}

function sellerRows(s: InvoiceSeller | null): [string, string | undefined][] {
  return [
    ['نام', s?.name ?? 'تدوین‌گر'],
    ['شناسهٔ ملی', s?.nationalId],
    ['کد اقتصادی', s?.economicCode],
    ['کد پستی', s?.postalCode],
    ['نشانی', s?.address],
    ['تلفن', s?.phone],
  ];
}

function buyerRows(b: InvoiceBuyer | null): [string, string | undefined][] {
  if (!b) return [['نوع', 'شخص حقیقی']];
  return [
    [b.buyerType === 'company' ? 'نام شرکت' : 'نام', b.name],
    [b.buyerType === 'company' ? 'شناسهٔ ملی' : 'کد ملی', b.nationalId],
    ['کد اقتصادی', b.economicCode],
    ['کد پستی', b.postalCode],
    ['نشانی', b.address],
    ['تلفن', b.phone],
  ];
}

export function InvoiceView({ id }: { id: string }) {
  const apis = useApis();
  const { toast } = useFeedback();
  const inv = useResource(() => apis.billing.invoice(id), [id, apis]);
  const [editing, setEditing] = useState(false);
  const [opening, setOpening] = useState(false);

  if (inv.error) return <Alert tone="danger">{inv.error}</Alert>;
  if (!inv.data) return <Skeleton className="mx-auto h-[40rem] max-w-3xl rounded-2xl" />;
  const d = inv.data;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link href="/billing/invoices" className="inline-flex items-center gap-1.5 text-sm font-bold text-fg-muted hover:text-fg">
          <IconArrowLeft size={16} className="rotate-180" /> فاکتورها
        </Link>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
            ویرایش اطلاعات خریدار
          </Button>
          <Button
            variant="outline"
            size="sm"
            loading={opening}
            onClick={async () => {
              setOpening(true);
              try {
                const { url } = await apis.billing.invoiceLink(id);
                window.open(url, '_blank', 'noopener');
              } catch (err) {
                toast(errorText(err), 'error');
              } finally {
                setOpening(false);
              }
            }}
          >
            نسخهٔ رسمی (HTML)
          </Button>
          <Button size="sm" onClick={() => window.print()}>
            <IconPrinter size={16} /> چاپ
          </Button>
        </div>
      </div>

      <article data-testid="invoice" className="mx-auto w-full max-w-3xl rounded-2xl border border-border bg-white p-5 text-slate-900 shadow-[var(--shadow-card)] sm:p-8 print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-800 pb-4">
          <div>
            <h1 className="text-xl font-black">صورتحساب فروش کالا و خدمات</h1>
            <p className="mt-1 text-sm text-slate-600">تدوین‌گر — سرویس آنلاین تدوین ویدیو</p>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-slate-500">شمارهٔ فاکتور</dt>
            <dd className="font-black">{toPersianDigits(d.number)}</dd>
            <dt className="text-slate-500">تاریخ صدور</dt>
            <dd>{faDate(d.issuedAt)}</dd>
            <dt className="text-slate-500">سال مالی</dt>
            <dd>{toPersianDigits(String(d.fiscalYear))}</dd>
          </dl>
        </header>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 print:grid-cols-2">
          <Party title="مشخصات فروشنده" rows={sellerRows(d.seller)} />
          <Party title="مشخصات خریدار" rows={buyerRows(d.buyer)} />
        </div>

        <div className="relative mt-5 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-slate-100">
                {['ردیف', 'شرح کالا یا خدمت', 'تعداد', 'مبلغ واحد (تومان)', 'مبلغ کل (تومان)'].map((h) => (
                  <th key={h} className="border border-slate-300 px-2 py-2 text-start font-bold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.items.map((it, i) => (
                <tr key={i}>
                  <td className="border border-slate-300 px-2 py-2">{faNum(i + 1)}</td>
                  <td className="border border-slate-300 px-2 py-2">{it.descriptionFa}</td>
                  <td className="border border-slate-300 px-2 py-2">{faNum(it.quantity)}</td>
                  <td className="border border-slate-300 px-2 py-2">{tomanNumber(it.unitPriceRial)}</td>
                  <td className="border border-slate-300 px-2 py-2">{tomanNumber(it.totalRial)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4} className="border border-slate-300 px-2 py-2 text-start">
                  جمع مبلغ
                </td>
                <td className="border border-slate-300 px-2 py-2">{tomanNumber(d.subtotalRial)}</td>
              </tr>
              <tr>
                <td colSpan={4} className="border border-slate-300 px-2 py-2 text-start">
                  مالیات و عوارض ارزش افزوده ({faNum(d.vatPercent)}٪)
                </td>
                <td className="border border-slate-300 px-2 py-2">{tomanNumber(d.vatRial)}</td>
              </tr>
              <tr className="bg-slate-100 font-black">
                <td colSpan={4} className="border border-slate-300 px-2 py-2 text-start">
                  مبلغ قابل پرداخت
                </td>
                <td className="border border-slate-300 px-2 py-2" data-testid="invoice-total">
                  {tomanNumber(d.totalRial)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="mt-3 text-sm">
          <span className="text-slate-500">مبلغ به حروف: </span>
          <span className="font-bold">{numberToWordsFa(Math.round(d.totalRial / 10))} تومان</span>
        </p>
        <footer className="mt-8 grid grid-cols-2 gap-6 text-center text-sm text-slate-500">
          <div className="border-t border-dashed border-slate-300 pt-2">مهر و امضای فروشنده</div>
          <div className="border-t border-dashed border-slate-300 pt-2">مهر و امضای خریدار</div>
        </footer>
      </article>

      <Modal open={editing} onClose={() => setEditing(false)} title="اطلاعات خریدار در این فاکتور" size="md">
        <LegalInfoForm
          initial={d.buyer}
          submitLabel="به‌روزرسانی فاکتور"
          onCancel={() => setEditing(false)}
          onSubmit={async (v) => {
            const updated = await apis.billing.setInvoiceBuyer(id, v);
            inv.setData(updated);
            setEditing(false);
            toast('اطلاعات خریدار فاکتور به‌روز شد.', 'success');
          }}
        />
      </Modal>
    </div>
  );
}
