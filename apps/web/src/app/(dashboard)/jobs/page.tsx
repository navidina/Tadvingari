import type { Metadata } from 'next';
import { JobsPage } from './jobs-page';

export const metadata: Metadata = { title: 'کارها و خروجی‌ها' };

export default function Page() {
  return <JobsPage />;
}
