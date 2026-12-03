'use client';

import Link from 'next/link';
import { JOB_TYPE_LABELS_FA, type JobType } from '@tadvingari/shared';
import { WeeklyBarChart, weekLabel } from '@/components/admin/bar-chart';
import { useResource } from '@/components/account/use-resource';
import { useApis } from '@/components/account/workspace';
import { faDateTime, faNum, faPercent, toman } from '@/components/ui/format';
import { IconBuilding, IconChart, IconCoin, IconFlag, IconRefresh, IconUsers } from '@/components/ui/icons';
import { TableWrap, tdClass, thClass } from '@/components/ui/misc';
import { Alert, Badge, Button, Card, CardHeader, PageHeader, Skeleton, StatCard } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { StackTable } from '@/components/ui/stack-table';

function Target({ value }: { value: number | string | null | undefined }) {
  if (value === null || value === undefined) return null;
  return <span className="text-fg-muted">هدف: {typeof value === 'number' ? (value > 0 && value < 1 ? faPercent(value) : faNum(value)) : value}</span>;
}

export function KpiPage() {
  const apis = useApis();
  const kpi = useResource(() => apis.admin.kpis(), [apis]);
  const summary = useResource(() => apis.admin.summary(), [apis]);
  const k = kpi.data;
  const t = k?.targets ?? {};
  const north = k?.weeklyExportedVideos;
  const funnel = k?.activationFunnel30d;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={<Badge tone="danger">مدیریت</Badge>}
        title="شاخص‌های کلیدی"
        description={k ? `به‌روزشده ${faDateTime(k.asOf)}` : 'ستارهٔ قطبی: ویدیوهای خروجی‌گرفته در هفته'}
        actions={
          <Button variant="outline" size="sm" onClick={() => void kpi.reload()} loading={kpi.loading}>
            <IconRefresh size={16} /> به‌روزرسانی
          </Button>
        }
      />
      {kpi.error ? <Alert tone="danger">{kpi.error}</Alert> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="admin-kpis">
        <StatCard label="ویدیوی خروجی (هفتهٔ گذشته)" value={k ? faNum(north?.lastCompleteWeek?.exportedVideos ?? 0) : '…'} icon={<IconChart size={18} />} hint={<Target value={t.weekly_exported_videos?.phase1} />} />
        <StatCard label="کاربر فعال هفتگی" value={k ? faNum(k.wau) : '…'} icon={<IconUsers size={18} />} tone="accent" hint={<Target value={t.wau?.phase1} />} />
        <StatCard label="درصد پرداخت‌کننده" value={k ? (k.payingUsers.payingPctOfWau === null ? '—' : `${faNum(k.payingUsers.payingPctOfWau, 1)}٪`) : '…'} icon={<IconCoin size={18} />} tone="success" hint={k ? `${faNum(k.payingUsers.payingUsers)} کاربر` : undefined} />
        <StatCard
          label="حاشیهٔ سود هوش مصنوعی"
          value={k ? faPercent(k.aiGrossMargin.margin, 1) : '…'}
          tone={k && !k.aiGrossMargin.meetsTarget ? 'neutral' : 'success'}
          hint={k ? <span className={cn(!k.aiGrossMargin.meetsTarget && 'font-bold text-danger')}>هدف {faPercent(k.aiGrossMargin.target)}</span> : undefined}
        />
        <StatCard label="ماندگاری هفتهٔ دوم" value={k?.week2Retention.latest ? `${faNum(k.week2Retention.latest.week2RetentionPct, 1)}٪` : '—'} tone="neutral" hint={k?.week2Retention.latest ? `کوهورت ${weekLabel(k.week2Retention.latest.cohortWeek)}` : undefined} />
        <StatCard label="مشتری کسب‌وکار" value={k ? faNum(k.businessCustomers.businessCustomers) : '…'} icon={<IconBuilding size={18} />} hint={k ? `${faNum(k.businessCustomers.apiActiveTeams)} تیم فعال در API` : undefined} />
        <StatCard label="لیست انتظار" value={k ? faNum(k.waitlist.waitlistEntries) : '…'} tone="accent" hint={k ? `${faNum(k.waitlist.waitlistLast7d)} در ۷ روز · ${faNum(k.waitlist.waitlistConverted)} تبدیل‌شده · ${faNum(k.waitlist.presaleIntent ?? 0)} آمادهٔ پیش‌خرید` : undefined} />
        <StatCard label="گزارش‌های باز" value={summary.data ? faNum(summary.data.reports.open ?? 0) : '…'} icon={<IconFlag size={18} />} tone="neutral" hint={summary.data ? `${faNum(summary.data.jobs.queued)} کار در صف` : undefined} />
      </div>

      <Card className="p-5">
        <CardHeader title="ستارهٔ قطبی — ویدیوهای خروجی‌گرفته در هفته" description={north?.currentWeek ? `هفتهٔ جاری تا الان: ${faNum(north.currentWeek.exportedVideos)} ویدیو` : undefined} />
        <div className="mt-5">
          {north ? (
            <WeeklyBarChart
              caption="ویدیوهای خروجی‌گرفته در هر هفته"
              unit="ویدیو"
              data={north.series.map((w) => ({ key: w.weekStart, label: weekLabel(w.weekStart), value: w.exportedVideos, detail: `${faNum(w.exportedInApp)} در اپ · ${faNum(w.exportedViaApi)} با API · ${faNum(w.exportingUsers)} کاربر` }))}
            />
          ) : (
            <Skeleton className="h-44 w-full" />
          )}
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <CardHeader title="کاربران فعال هفتگی" />
          <div className="mt-5">{k ? <WeeklyBarChart caption="کاربران فعال در هر هفته" unit="کاربر" height={150} data={k.wauWeekly.map((w) => ({ key: w.weekStart, label: weekLabel(w.weekStart), value: w.activeUsers }))} /> : <Skeleton className="h-36 w-full" />}</div>
        </Card>
        <Card className="p-5">
          <CardHeader title="قیف فعال‌سازی (۳۰ روز)" />
          {funnel ? (
            <ol className="mt-4 flex flex-col gap-2.5">
              {[
                ['ثبت‌نام', funnel.signups],
                ['آپلود ویدیو', funnel.uploaded],
                ['زیرنویس خودکار', funnel.transcribed],
                ['خروجی گرفت', funnel.exported],
                ['خروجی در روز اول', funnel.exportedFirstDay],
              ].map(([label, n]) => {
                const pct = funnel.signups > 0 ? (Number(n) / funnel.signups) * 100 : 0;
                return (
                  <li key={String(label)}>
                    <div className="mb-1 flex justify-between text-sm">
                      <span>{label}</span>
                      <span className="text-fg-muted">
                        {faNum(Number(n))} · {faNum(Math.round(pct))}٪
                      </span>
                    </div>
                    <div className="h-2.5 overflow-hidden rounded-full bg-surface-muted">
                      <div className="h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} />
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <Skeleton className="mt-4 h-36 w-full" />
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <CardHeader title="حاشیهٔ سود به تفکیک عملیات" description={k ? `درآمد ${toman(k.aiGrossMargin.revenueRial)} · هزینه ${toman(k.aiGrossMargin.costRial)}` : undefined} />
          {k?.aiGrossMargin.byType.length ? (
            <TableWrap className="mt-3">
              <StackTable>
                <thead>
                  <tr>
                    <th className={thClass}>عملیات</th>
                    <th className={thClass}>تعداد</th>
                    <th className={thClass}>توکن</th>
                    <th className={thClass}>حاشیه</th>
                  </tr>
                </thead>
                <tbody>
                  {k.aiGrossMargin.byType.map((r) => (
                    <tr key={r.type}>
                      <td className={tdClass}>{JOB_TYPE_LABELS_FA[r.type as JobType] ?? r.type}</td>
                      <td className={tdClass}>{faNum(r.jobs)}</td>
                      <td className={tdClass}>{faNum(r.tokensCharged)}</td>
                      <td className={tdClass}>
                        <Badge tone={r.meetsTarget ? 'success' : 'danger'}>{faPercent(r.margin, 1)}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </StackTable>
            </TableWrap>
          ) : (
            <p className="mt-3 text-sm text-fg-muted">هنوز کار هوش مصنوعی‌ای در این بازه انجام نشده است.</p>
          )}
          <Link href="/admin/pricing" className="mt-3 inline-block text-sm font-bold text-brand-600 dark:text-brand-300">
            تنظیم قیمت‌گذاری
          </Link>
        </Card>
        <Card className="p-5">
          <CardHeader title="ماندگاری کوهورت‌ها (هفتهٔ دوم)" />
          {k?.week2Retention.cohorts.length ? (
            <TableWrap className="mt-3">
              <StackTable>
                <thead>
                  <tr>
                    <th className={thClass}>هفتهٔ ثبت‌نام</th>
                    <th className={thClass}>ثبت‌نام</th>
                    <th className={thClass}>برگشته</th>
                    <th className={thClass}>ماندگاری</th>
                  </tr>
                </thead>
                <tbody>
                  {k.week2Retention.cohorts.map((c) => (
                    <tr key={c.cohortWeek}>
                      <td className={tdClass}>{weekLabel(c.cohortWeek)}</td>
                      <td className={tdClass}>{faNum(c.signups)}</td>
                      <td className={tdClass}>{faNum(c.retainedWeek2)}</td>
                      <td className={tdClass}>{faNum(c.week2RetentionPct, 1)}٪</td>
                    </tr>
                  ))}
                </tbody>
              </StackTable>
            </TableWrap>
          ) : (
            <p className="mt-3 text-sm text-fg-muted">دادهٔ کافی برای کوهورت وجود ندارد.</p>
          )}
          {k?.waitlist.bySource.length ? (
            <>
              <h3 className="mt-5 text-sm font-bold">منابع لیست انتظار</h3>
              <ul className="mt-2 flex flex-wrap gap-2">
                {k.waitlist.bySource.map((s) => (
                  <li key={s.source} className="rounded-full bg-surface-muted px-3 py-1 text-xs">
                    {s.source}: <b>{faNum(s.entries)}</b>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
