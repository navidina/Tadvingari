/*
 * Buyer legal info validation for official invoices (mirrors invoiceBuyerSchema; unit tested).
 */
import { toEnglishDigits, type InvoiceBuyer } from '@tadvingari/shared';

export type LegalErrors = Partial<Record<keyof InvoiceBuyer, string>>;

/** Normalizes digits and blanks; returns the body to send plus field errors (Persian). */
export function validateLegalInfo(input: InvoiceBuyer): { value: InvoiceBuyer; errors: LegalErrors } {
  const digits = (v: string | undefined) => (v ? toEnglishDigits(v).replace(/[\s-]/g, '') : '');
  const value: InvoiceBuyer = { buyerType: input.buyerType, name: input.name.trim() };
  const nationalId = digits(input.nationalId);
  const economicCode = digits(input.economicCode);
  const postalCode = digits(input.postalCode);
  const phone = digits(input.phone);
  const address = input.address?.trim() ?? '';
  if (nationalId) value.nationalId = nationalId;
  if (economicCode) value.economicCode = economicCode;
  if (postalCode) value.postalCode = postalCode;
  if (phone) value.phone = phone;
  if (address) value.address = address;

  const errors: LegalErrors = {};
  if (value.name.length < 2) errors.name = input.buyerType === 'company' ? 'نام شرکت را وارد کنید.' : 'نام و نام خانوادگی را وارد کنید.';
  if (nationalId && !/^\d{10,11}$/.test(nationalId)) errors.nationalId = input.buyerType === 'company' ? 'شناسهٔ ملی شرکت ۱۱ رقم است.' : 'کد ملی ۱۰ رقم است.';
  if (input.buyerType === 'company' && !nationalId) errors.nationalId = 'شناسهٔ ملی شرکت الزامی است.';
  if (economicCode && !/^\d{1,20}$/.test(economicCode)) errors.economicCode = 'کد اقتصادی فقط شامل رقم است.';
  if (postalCode && !/^\d{10}$/.test(postalCode)) errors.postalCode = 'کد پستی ۱۰ رقم است.';
  if (phone && !/^\d{4,20}$/.test(phone)) errors.phone = 'شمارهٔ تماس معتبر نیست.';
  if (address.length > 500) errors.address = 'نشانی طولانی است.';
  return { value, errors };
}
