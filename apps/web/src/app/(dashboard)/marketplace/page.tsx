import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MarketplacePage } from './marketplace-page';

export const metadata: Metadata = { title: 'بازارچهٔ قالب' };

export default function Page() {
  return (
    <Suspense>
      <MarketplacePage />
    </Suspense>
  );
}
