'use client';

import { useEffect, useState } from 'react';
import { JOB_STATUS_LABELS_FA, JOB_TYPE_LABELS_FA, type JobStatus } from '@tadvingari/shared';
import { JOB_STATUS_TONE } from '@/components/account/jobs';
import { useResource } from '@/components/account/use-resource';
import { useApis } from '@/components/account/workspace';
import { faDuration, faNum, faPercent, faRelative } from '@/components/ui/format';
import { IconAlert, IconClock, IconFilm, IconRefresh } from '@/components/ui/icons';
import { TableWrap, tdClass, thClass } from '@/components/ui/misc';
import { Alert, Badge, Button, Card, CardHeader, PageHeader, Select, Skeleton, StatCard } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { StackTable } from '@/components/ui/stack-table';

export function JobsMonitorPage() {
  const apis = useApis();
  const [hours, setHours] = useState(24);
  const [status, setStatus] = useState<JobStatus | ''>('');
  const overview = useResource(() => apis.admin.jobsOverview(hours), [hours, apis]);
  const jobs = useResource(() => apis.admin.jobs({ status: status || undefined }), [status, apis]);
  const o = overview.data;

  useEffect(() => {
    const t = setInterval(() => {
      void overview.reload();
      void jobs.reload();
    }, 15_000);
    return () => clearInterval(t);
  }, [overview, jobs]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={<Badge tone="danger">مدیریت</Badge>}
        title="پایش کارها"
        description="صف رندر و هوش مصنوعی؛ هر ۱۵ ثانیه به‌روز می‌شود"
        actions={
          <div className="flex gap-2">
            <Select aria-label="بازهٔ زمانی" value={hours} onChange={(e) => setHours(Number(e.target.value))} className="h-10 w-32">
              <option value={1}>۱ ساعت</option>
              <option value={24}>۲۴ ساعت</option>
              <option value={168}>۷ روز</option>
            </Select>
            <Button variant="outline" size="sm" className="h-10" onClick={() => { void overview.reload(); void jobs.reload(); }}>
              <IconRefresh size={16} />
            </Button>
          </div>
        }
      />
      {overview.error ? <Alert tone="danger">{overview.error}</Alert> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="در صف" value={o ? faNum(o.backlog.queued) : '…'} icon={<IconClock size={18} />} hint={o?.backlog.oldestQueuedAgeSec ? `قدیمی‌ترین: ${faDuration(o.backlog.oldestQueuedAgeSec)}` : undefined} />
        <StatCard label="در حال اجرا" value={o ? faNum(o.backlog.running) : '…'} icon={<IconFilm size={18} />} tone="accent" />
        <StatCard label="نرخ خطا" value={o ? faPercent(o.failureRate, 1) : '…'} icon={<IconAlert size={18} />} tone={o && (o.failureRate ?? 0) > 0.05 ? 'neutral' : 'success'} />
        <StatCard label="موفق در بازه" value={o ? faNum(o.byType.reduce((s, t) => s + t.succeeded, 0)) : '…'} tone="success" />
      </div>
      <Card className="p-5">
        <CardHeader title="به تفکیک نوع کار" />
        {o && !o.byType.length ? (
          <p className="mt-3 text-sm text-fg-muted">در این بازه کاری ثبت نشده است.</p>
        ) : o ? (
          <TableWrap className="mt-3">
            <StackTable>
              <thead>
                <tr>
                  {['نوع', 'صف', 'اجرا', 'موفق', 'ناموفق', 'میانگین انتظار', 'میانگین اجرا', 'توکن', 'هزینهٔ دلاری'].map((h) => (
                    <th key={h} className={thClass}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {o.byType.map((t) => (
                  <tr key={t.type}>
                    <td className={cn(tdClass, 'font-bold')}>{JOB_TYPE_LABELS_FA[t.type]}</td>
                    <td className={tdClass}>{faNum(t.queued)}</td>
                    <td className={tdClass}>{faNum(t.running)}</td>
                    <td className={tdClass}>{faNum(t.succeeded)}</td>
                    <td className={cn(tdClass, t.failed > 0 && 'font-bold text-danger')}>{faNum(t.failed)}</td>
                    <td className={tdClass}>{t.avgWaitSec !== null ? faDuration(t.avgWaitSec) : '—'}</td>
                    <td className={tdClass}>{t.avgDurationSec !== null ? faDuration(t.avgDurationSec) : '—'}</td>
                    <td className={tdClass}>{faNum(t.tokensCharged)}</td>
                    <td className={tdClass}>${faNum(t.providerCostUsd, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </TableWrap>
        ) : (
          <Skeleton className="mt-3 h-32 w-full" />
        )}
      </Card>
      {o?.recentFailures.length ? (
        <Card className="p-5">
          <CardHeader title="خطاهای اخیر" />
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {o.recentFailures.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-red-50 px-3 py-2 dark:bg-red-950/30">
                <Badge tone="danger">{JOB_TYPE_LABELS_FA[f.type]}</Badge>
                <span className="flex-1">{f.error?.messageFa ?? f.error?.message ?? 'خطای نامشخص'}</span>
                <code dir="ltr" className="text-xs text-fg-muted">
                  {f.error?.code}
                </code>
                <span className="text-xs text-fg-muted">
                  تلاش {faNum(f.attempts)} · {f.finishedAt ? faRelative(f.finishedAt) : ''}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card className="p-5">
        <CardHeader
          title="آخرین کارها"
          actions={
            <Select aria-label="وضعیت" value={status} onChange={(e) => setStatus(e.target.value as JobStatus | '')} className="h-9 w-40">
              <option value="">همه</option>
              {(Object.keys(JOB_STATUS_LABELS_FA) as JobStatus[]).map((s) => (
                <option key={s} value={s}>
                  {JOB_STATUS_LABELS_FA[s]}
                </option>
              ))}
            </Select>
          }
        />
        {jobs.data && !jobs.data.items.length ? (
          <p className="mt-3 text-sm text-fg-muted">کاری با این وضعیت پیدا نشد.</p>
        ) : jobs.data ? (
          <TableWrap className="mt-3">
            <StackTable>
              <thead>
                <tr>
                  {['شناسه', 'نوع', 'وضعیت', 'پیشرفت', 'ارائه‌دهنده', 'توکن', 'ایجاد'].map((h) => (
                    <th key={h} className={thClass}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {jobs.data.items.map((j) => (
                  <tr key={j.id}>
                    <td className={tdClass}>
                      <code dir="ltr" className="text-xs">
                        {j.id.slice(0, 8)}
                      </code>
                      {j.apiKeyId ? <Badge className="ms-1">API</Badge> : null}
                    </td>
                    <td className={tdClass}>{JOB_TYPE_LABELS_FA[j.type]}</td>
                    <td className={tdClass}>
                      <Badge tone={JOB_STATUS_TONE[j.status]}>{JOB_STATUS_LABELS_FA[j.status]}</Badge>
                    </td>
                    <td className={tdClass}>{faNum(Math.round(j.progress))}٪</td>
                    <td className={cn(tdClass, 'text-fg-muted')}>{j.provider ?? '—'}</td>
                    <td className={tdClass}>{faNum(j.tokensCharged || j.tokensReserved)}</td>
                    <td className={cn(tdClass, 'text-fg-muted')}>{faRelative(j.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </TableWrap>
        ) : (
          <Skeleton className="mt-3 h-40 w-full" />
        )}
      </Card>
    </div>
  );
}
