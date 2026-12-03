'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { JobRow, useLiveJobs } from '@/components/account/jobs';
import { NewProjectPanel } from '@/components/account/new-project';
import { ProjectCard } from '@/components/account/projects';
import { UsageMeters } from '@/components/account/usage-meters';
import { useShell } from '@/components/account/dashboard-shell';
import { useResource } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { IconFilm, IconSearch } from '@/components/ui/icons';
import { Alert, Button, EmptyState, Input, Skeleton } from '@/components/ui/primitives';
import { useAuth } from '@/lib/auth-context';

export function DashboardHome() {
  const apis = useApis();
  const { user } = useAuth();
  const { teamId, team } = useWorkspace();
  const { reloadWallet } = useShell();
  const params = useSearchParams();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const projects = useResource(() => apis.workspace.projects(teamId, { q: query, limit: 24 }), [teamId, query, apis]);
  const jobsRes = useResource(() => apis.workspace.jobs(teamId, { limit: 5 }), [teamId, apis]);
  const usage = useResource(() => apis.billing.usage(teamId), [teamId, apis]);
  const jobs = useLiveJobs(jobsRes.data?.items, () => {
    void jobsRes.reload();
    void reloadWallet();
    void projects.reload();
  });
  const welcome = params.get('welcome') === '1';
  const firstName = user?.name?.trim().split(/\s+/)[0];

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-black">{firstName ? `سلام ${firstName}!` : 'سلام!'}</h1>
        <p className="mt-1 text-sm text-fg-muted">{team ? `فضای تیمی «${team.name}»` : 'فضای شخصی شما'}</p>
      </div>
      {welcome ? (
        <Alert tone="success" title="به تدوین‌گر خوش آمدید!">
          توکن هدیهٔ این ماه در کیف پولتان است. با «آپلود و زیرنویس خودکار» شروع کنید یا یک قالب نوروزی بردارید.
        </Alert>
      ) : null}

      <NewProjectPanel />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="projects-title" className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 id="projects-title" className="text-lg font-black">
              پروژه‌ها
            </h2>
            <form
              role="search"
              className="relative w-full sm:w-64"
              onSubmit={(e) => {
                e.preventDefault();
                setQuery(q.trim());
              }}
            >
              <label htmlFor="project-search" className="sr-only">
                جست‌وجوی پروژه
              </label>
              <IconSearch size={17} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-fg-muted" />
              <Input id="project-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="جست‌وجو در پروژه‌ها" className="h-10 ps-9" />
            </form>
          </div>
          {projects.error ? <Alert tone="danger" action={<Button size="sm" variant="outline" onClick={() => void projects.reload()}>تلاش دوباره</Button>}>{projects.error}</Alert> : null}
          {projects.loading && !projects.data ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <li key={i}>
                  <Skeleton className="aspect-[4/3] w-full rounded-2xl" />
                  <Skeleton className="mt-2 h-4 w-2/3" />
                </li>
              ))}
            </ul>
          ) : projects.data && projects.data.items.length > 0 ? (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-3">
              {projects.data.items.map((p) => (
                <ProjectCard key={p.id} project={p} onChanged={() => void projects.reload()} />
              ))}
            </ul>
          ) : projects.data ? (
            <EmptyState
              icon={<IconFilm size={26} />}
              title={query ? 'پروژه‌ای پیدا نشد' : 'هنوز پروژه‌ای ندارید'}
              body={query ? 'عبارت دیگری را جست‌وجو کنید.' : 'از بالای همین صفحه اولین ویدیوی خود را بسازید.'}
            />
          ) : null}
        </section>

        <aside className="flex flex-col gap-6">
          <UsageMeters usage={usage.data} loading={usage.loading} />
          <section aria-labelledby="jobs-title">
            <div className="mb-3 flex items-center justify-between">
              <h2 id="jobs-title" className="font-black">
                کارهای اخیر
              </h2>
              <Link href="/jobs" className="text-sm font-bold text-brand-600 dark:text-brand-300">
                همه
              </Link>
            </div>
            {jobsRes.loading && !jobsRes.data ? (
              <Skeleton className="h-24 w-full rounded-2xl" />
            ) : jobs.length ? (
              <ul className="flex flex-col gap-2.5">
                {jobs.map((j) => (
                  <JobRow key={j.id} job={j} onChanged={() => void jobsRes.reload()} />
                ))}
              </ul>
            ) : (
              <p className="rounded-2xl border border-dashed border-border p-5 text-center text-sm text-fg-muted">هنوز کاری اجرا نشده است.</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
