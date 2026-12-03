import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AcceptInvite } from './accept-invite';

export const metadata: Metadata = { title: 'دعوت به تیم' };

export default function Page() {
  return (
    <Suspense>
      <AcceptInvite />
    </Suspense>
  );
}
