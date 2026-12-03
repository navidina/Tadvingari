import type { Metadata } from 'next';
import { KpiPage } from './kpi-page';

export const metadata: Metadata = { title: 'مدیریت — شاخص‌های کلیدی' };

export default function Page() {
  return <KpiPage />;
}
