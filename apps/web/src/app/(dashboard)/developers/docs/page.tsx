import type { Metadata } from 'next';
import Link from 'next/link';
import { readRepoDoc } from '@/components/marketing/legal-page';
import { Markdown } from '@/components/marketing/markdown';
import { IconArrowLeft } from '@/components/ui/icons';

export const metadata: Metadata = { title: 'مستندات API' };

export default function Page() {
  const source = readRepoDoc('api', 'public-api.md');
  return (
    <div className="flex flex-col gap-4">
      <Link href="/developers" className="inline-flex items-center gap-1.5 text-sm font-bold text-fg-muted hover:text-fg">
        <IconArrowLeft size={16} className="rotate-180" /> کلیدهای API
      </Link>
      <article className="rounded-[1.5rem] border border-border bg-surface p-5 shadow-[var(--shadow-card)] sm:p-8">
        <Markdown source={source} />
      </article>
    </div>
  );
}
