import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { devPagesEnabled } from '../dev-gate';
import { TimelinePlayground } from './playground';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'زمین بازی تایم‌لاین', robots: { index: false, follow: false } };

/** `?stress=1` adds a 400-clip track (10 minutes) to exercise virtualization. */
export default async function TimelinePlaygroundPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!devPagesEnabled()) notFound();
  const params = await searchParams;
  return <TimelinePlayground stress={params.stress === '1'} />;
}
