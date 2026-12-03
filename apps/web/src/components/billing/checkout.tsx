'use client';

/*
 * Checkout confirmation: item, price (+ VAT), who the invoice is issued to (saved legal info,
 * editable inline), then POST purchase/subscribe and redirect the browser to the bank gateway.
 */
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { toPersianDigits, type InvoiceBuyer } from '@tadvingari/shared';
import type { CheckoutResponse } from '@/lib/api/billing';
import { faNum, toman } from '../ui/format';
import { IconCard, IconLock } from '../ui/icons';
import { Modal } from '../ui/overlay';
import { Alert, Button } from '../ui/primitives';
import { errorText, useResource } from '../account/use-resource';
import { useApis } from '../account/workspace';
import { LegalInfoForm } from './legal-form';
import { VAT_PERCENT_DEFAULT, withVat } from './money';

export { VAT_PERCENT_DEFAULT, withVat };


export interface CheckoutItem {
  title: ReactNode;
  detail?: ReactNode;
  amountRial: number;
  start: (buyer?: InvoiceBuyer) => Promise<CheckoutResponse>;
}

export function CheckoutModal({ item, onClose }: { item: CheckoutItem | null; onClose: () => void }) {
  const apis = useApis();
  const legal = useResource(() => apis.billing.legal(), [apis], { enabled: Boolean(item) });
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buyer = legal.data?.legalInfo ?? null;
  const totals = item ? withVat(item.amountRial) : null;

  const pay = async () => {
    if (!item) return;
    setBusy(true);
    setError(null);
    try {
      const res = await item.start(buyer ?? undefined);
      window.location.assign(res.redirectUrl);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <Modal open={Boolean(item)} onClose={busy ? () => undefined : onClose} title="تأیید و پرداخت" size="md" testId="checkout-modal">
      {item && totals ? (
        <div className="flex flex-col gap-4">
          <div className="rounded-xl border border-border p-4">
            <p className="font-bold">{item.title}</p>
            {item.detail ? <p className="mt-0.5 text-sm text-fg-muted">{item.detail}</p> : null}
            <dl className="mt-3 flex flex-col gap-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-fg-muted">مبلغ</dt>
                <dd>{toman(totals.subtotal)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-fg-muted">مالیات بر ارزش افزوده ({faNum(VAT_PERCENT_DEFAULT)}٪)</dt>
                <dd>{toman(totals.vat)}</dd>
              </div>
              <div className="mt-1 flex justify-between border-t border-border pt-2 text-base font-black">
                <dt>مبلغ قابل پرداخت</dt>
                <dd data-testid="checkout-total">{toman(totals.total)}</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl bg-surface-muted/60 p-4 text-sm">
            {editing ? (
              <LegalInfoForm
                initial={buyer}
                submitLabel="ذخیره برای فاکتور"
                onCancel={() => setEditing(false)}
                onSubmit={async (v) => {
                  const r = await apis.billing.saveLegal(v);
                  legal.setData({ legalInfo: r.legalInfo });
                  setEditing(false);
                }}
              />
            ) : (
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold">فاکتور به نام</p>
                  <p className="mt-0.5 text-fg-muted">
                    {buyer ? `${buyer.name}${buyer.nationalId ? ` · ${buyer.buyerType === 'company' ? 'شناسهٔ ملی' : 'کد ملی'} ${toPersianDigits(buyer.nationalId)}` : ''}` : 'شخص حقیقی (بدون اطلاعات حقوقی)'}
                  </p>
                </div>
                <button type="button" onClick={() => setEditing(true)} className="shrink-0 font-bold text-brand-600 dark:text-brand-300">
                  {buyer ? 'ویرایش' : 'افزودن اطلاعات حقوقی'}
                </button>
              </div>
            )}
          </div>

          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Button size="lg" onClick={pay} loading={busy} disabled={editing} data-testid="checkout-pay">
            <IconCard size={18} /> پرداخت {toman(totals.total)}
          </Button>
          <p className="flex items-center justify-center gap-1.5 text-center text-xs text-fg-muted">
            <IconLock size={14} /> انتقال به درگاه امن بانکی ·{' '}
            <Link href="/terms" className="underline">
              شرایط خرید
            </Link>
          </p>
        </div>
      ) : null}
    </Modal>
  );
}
