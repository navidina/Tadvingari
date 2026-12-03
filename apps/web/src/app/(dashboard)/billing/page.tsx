import type { Metadata } from 'next';
import { Suspense } from 'react';
import { BillingPage } from './billing-page';

export const metadata: Metadata = { title: 'اشتراک و پرداخت‌ها' };

export default function Page() {
  return (
    <Suspense>
      <BillingPage />
    </Suspense>
  );
}
