import type { Metadata } from 'next';
import { JobsMonitorPage } from './jobs-monitor';

export const metadata: Metadata = { title: 'مدیریت — پایش کارها' };

export default function Page() {
  return <JobsMonitorPage />;
}
