import type { Metadata } from 'next';
import { InvoicesPage } from './invoices-page';

export const metadata: Metadata = { title: 'فاکتورها' };

export default function Page() {
  return <InvoicesPage />;
}
