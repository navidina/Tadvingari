import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { DashboardShell } from '@/components/account/dashboard-shell';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Route group (dashboard): signed-in area — projects, templates, wallet, billing, team, admin. */
export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <DashboardShell>{children}</DashboardShell>;
}
