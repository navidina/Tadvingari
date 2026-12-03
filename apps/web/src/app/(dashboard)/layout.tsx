import type { ReactNode } from 'react';

/** Route group (dashboard): /projects, /wallet, /settings, /team … — app shell is added by the dashboard engineer. */
export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh">{children}</div>;
}
