import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TeamPage } from './team-page';

export const metadata: Metadata = { title: 'تیم' };

export default function Page() {
  return (
    <Suspense>
      <TeamPage />
    </Suspense>
  );
}
