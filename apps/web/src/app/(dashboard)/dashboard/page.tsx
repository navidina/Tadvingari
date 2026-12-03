import type { Metadata } from 'next';
import { Suspense } from 'react';
import { DashboardHome } from './dashboard-home';

export const metadata: Metadata = { title: 'پیشخوان' };

export default function DashboardPage() {
  return (
    <Suspense>
      <DashboardHome />
    </Suspense>
  );
}
