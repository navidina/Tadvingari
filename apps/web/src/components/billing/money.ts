/* VAT arithmetic of the checkout (unit tested). */

export const VAT_PERCENT_DEFAULT = 10;

/** Pre-checkout total including VAT (the server is authoritative; this is for display). */
export function withVat(amountRial: number, vatPercent = VAT_PERCENT_DEFAULT): { subtotal: number; vat: number; total: number } {
  const vat = Math.round((amountRial * vatPercent) / 100);
  return { subtotal: amountRial, vat, total: amountRial + vat };
}
