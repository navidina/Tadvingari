import type { Metadata } from 'next';
import { InvoiceView } from './invoice-view';

export const metadata: Metadata = { title: 'فاکتور' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InvoiceView id={id} />;
}
