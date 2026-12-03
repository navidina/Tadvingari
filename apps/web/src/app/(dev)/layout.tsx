import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { devPagesEnabled } from './dev-gate';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Route group (dev): playgrounds that are disabled in production unless explicitly enabled. */
export default function DevLayout({ children }: { children: ReactNode }) {
  if (!devPagesEnabled()) notFound();
  return <div className="h-dvh overflow-hidden">{children}</div>;
}
