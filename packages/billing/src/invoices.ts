import type { DbOrTx } from '@tadvingari/db';
import type { IssueInvoiceInput, VatBreakdown } from './types';

type InvoiceRow = typeof import('@tadvingari/db').invoices.$inferSelect;

/** VAT on a subtotal, rounded to whole Rial. */
export function computeVat(subtotalRial: number, vatPercent: number): VatBreakdown {
  void subtotalRial;
  void vatPercent;
  throw new Error('not implemented');
}

/** Issue a gap-free sequentially numbered invoice for a paid payment (idempotent per payment). */
export async function issueInvoice(db: DbOrTx, input: IssueInvoiceInput): Promise<InvoiceRow> {
  void db;
  void input;
  throw new Error('not implemented');
}
