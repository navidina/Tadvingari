'use client';

/*
 * Buyer legal info for official invoices (فاکتور رسمی): individual or company, national id /
 * company id, economic code, postal code and address. Validation mirrors invoiceBuyerSchema.
 */
import { useState, type FormEvent } from 'react';
import { toEnglishDigits, type InvoiceBuyer } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';
import { Alert, Button, Field, Input, Textarea } from '../ui/primitives';
import { validateLegalInfo, type LegalErrors } from './legal';

export { validateLegalInfo, type LegalErrors };


export function LegalInfoForm({
  initial,
  onSubmit,
  submitLabel = 'ذخیره',
  onCancel,
  onClear,
}: {
  initial: InvoiceBuyer | null;
  onSubmit: (value: InvoiceBuyer) => Promise<void>;
  submitLabel?: string;
  onCancel?: () => void;
  onClear?: () => Promise<void>;
}) {
  const [form, setForm] = useState<InvoiceBuyer>(initial ?? { buyerType: 'individual', name: '' });
  const [errors, setErrors] = useState<LegalErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const company = form.buyerType === 'company';
  const set = (k: keyof InvoiceBuyer) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const { value, errors: errs } = validateLegalInfo(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(value);
    } catch (err) {
      setError(isApiError(err) ? err.messageFa : 'ذخیره انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4" data-testid="legal-form">
      <div role="radiogroup" aria-label="نوع خریدار" className="grid grid-cols-2 gap-2 rounded-xl bg-surface-muted p-1">
        {(['individual', 'company'] as const).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={form.buyerType === t} onClick={() => setForm((f) => ({ ...f, buyerType: t }))} className={form.buyerType === t ? 'rounded-lg bg-surface py-2 text-sm font-bold shadow' : 'rounded-lg py-2 text-sm font-medium text-fg-muted'}>
            {t === 'individual' ? 'شخص حقیقی' : 'شخص حقوقی (شرکت)'}
          </button>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={company ? 'نام شرکت' : 'نام و نام خانوادگی'} htmlFor="legal-name" error={errors.name} className="sm:col-span-2">
          <Input id="legal-name" value={form.name} onChange={set('name')} maxLength={200} invalid={Boolean(errors.name)} />
        </Field>
        <Field label={company ? 'شناسهٔ ملی' : 'کد ملی'} htmlFor="legal-nid" error={errors.nationalId} optional={!company}>
          <Input id="legal-nid" dir="ltr" inputMode="numeric" value={form.nationalId ?? ''} onChange={set('nationalId')} maxLength={11} invalid={Boolean(errors.nationalId)} />
        </Field>
        <Field label="کد اقتصادی" htmlFor="legal-eco" error={errors.economicCode} optional>
          <Input id="legal-eco" dir="ltr" inputMode="numeric" value={form.economicCode ?? ''} onChange={set('economicCode')} maxLength={20} invalid={Boolean(errors.economicCode)} />
        </Field>
        <Field label="کد پستی" htmlFor="legal-postal" error={errors.postalCode} optional>
          <Input id="legal-postal" dir="ltr" inputMode="numeric" value={form.postalCode ?? ''} onChange={set('postalCode')} maxLength={10} invalid={Boolean(errors.postalCode)} />
        </Field>
        <Field label="تلفن" htmlFor="legal-phone" error={errors.phone} optional>
          <Input id="legal-phone" dir="ltr" inputMode="tel" value={form.phone ?? ''} onChange={set('phone')} maxLength={20} invalid={Boolean(errors.phone)} />
        </Field>
        <Field label="نشانی" htmlFor="legal-address" error={errors.address} optional className="sm:col-span-2">
          <Textarea id="legal-address" rows={2} value={form.address ?? ''} onChange={set('address')} maxLength={500} />
        </Field>
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        {onClear && initial ? (
          <Button
            type="button"
            variant="ghost"
            className="me-auto text-danger"
            onClick={async () => {
              setBusy(true);
              try {
                await onClear();
                setForm({ buyerType: 'individual', name: '' });
              } finally {
                setBusy(false);
              }
            }}
          >
            حذف اطلاعات
          </Button>
        ) : null}
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            انصراف
          </Button>
        ) : null}
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
