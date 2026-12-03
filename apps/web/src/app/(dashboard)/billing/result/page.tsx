import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PaymentResult } from './payment-result';

export const metadata: Metadata = { title: 'نتیجهٔ پرداخت' };

export default function Page() {
  return (
    <Suspense>
      <PaymentResult />
    </Suspense>
  );
}
