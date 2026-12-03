'use client';

import { useState } from 'react';
import type { JobStatus } from '@tadvingari/shared';
import { JobRow, useLiveJobs } from '@/components/account/jobs';
import { useShell } from '@/components/account/dashboard-shell';
import { useResource } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { IconFilm } from '@/components/ui/icons';
import { Alert, Button, EmptyState, PageHeader, Skeleton, Tabs } from '@/components/ui/primitives';
import type { JobListItem } from '@/lib/api/workspace';

type Filter = 'all' | JobStatus;

export function JobsPage() {
  const apis = useApis();
  const { teamId } = useWorkspace();
  const { reloadWallet } = useShell();
  const [filter, setFilter] = useState<Filter>('all');
  const [more, setMore] = useState<JobListItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const res = useResource(async () => {
    const page = await apis.workspace.jobs(teamId, { limit: 20, status: filter === 'all' ? undefined : filter });
    setMore([]);
    setCursor(page.nextCursor);
    return page.items;
  }, [teamId, filter, apis]);
  const jobs = useLiveJobs(res.data ? [...res.data, ...more] : undefined, () => {
    void reloadWallet();
    void res.reload();
  });

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await apis.workspace.jobs(teamId, { limit: 20, cursor, status: filter === 'all' ? undefined : filter });
      setMore((m) => [...m, ...page.items]);
      setCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="کارها و خروجی‌ها" description="رندرها و کارهای هوش مصنوعی با وضعیت زنده؛ خروجی‌های آماده را از همین‌جا دانلود کنید." />
      <Tabs
        label="فیلتر وضعیت"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: 'همه' },
          { value: 'running', label: 'در حال اجرا' },
          { value: 'queued', label: 'در صف' },
          { value: 'succeeded', label: 'انجام‌شده' },
          { value: 'failed', label: 'ناموفق' },
        ]}
      />
      {res.error ? <Alert tone="danger">{res.error}</Alert> : null}
      {res.loading && !res.data ? (
        <div className="flex flex-col gap-2.5">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-20 w-full rounded-2xl" />
          ))}
        </div>
      ) : jobs.length ? (
        <ul className="flex flex-col gap-2.5">
          {jobs.map((j) => (
            <JobRow key={j.id} job={j} onChanged={() => void res.reload()} />
          ))}
        </ul>
      ) : res.data ? (
        <EmptyState icon={<IconFilm size={26} />} title="کاری پیدا نشد" body="رندرها و کارهای هوش مصنوعی شما اینجا نمایش داده می‌شود." />
      ) : null}
      {cursor ? (
        <div className="flex justify-center">
          <Button variant="outline" onClick={loadMore} loading={loadingMore}>
            موارد بیشتر
          </Button>
        </div>
      ) : null}
    </div>
  );
}
