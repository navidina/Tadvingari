'use client';

import { useState } from 'react';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis } from '@/components/account/workspace';
import { faDateTime } from '@/components/ui/format';
import { IconFlag } from '@/components/ui/icons';
import { useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Skeleton, Tabs, Textarea, type BadgeTone } from '@/components/ui/primitives';
import type { AbuseReportView, AbuseStatus } from '@/lib/api/admin';

const TONE: Record<AbuseStatus, BadgeTone> = { open: 'danger', reviewing: 'warning', resolved: 'success', dismissed: 'neutral' };
const TARGET_LABELS: Record<AbuseReportView['targetType'], string> = { project: 'پروژه', asset: 'فایل', template: 'قالب', user: 'کاربر', render: 'خروجی' };

function ReportCard({ r, onChanged }: { r: AbuseReportView; onChanged: () => void }) {
  const apis = useApis();
  const { toast, confirm } = useFeedback();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (status: AbuseStatus, action: 'none' | 'takedown' = 'none') => {
    if (action === 'takedown' && !(await confirm({ title: 'حذف محتوا؟', body: 'محتوای گزارش‌شده از دسترس خارج می‌شود.', confirmLabel: 'حذف محتوا', danger: true }))) return;
    setBusy(true);
    try {
      await apis.admin.transitionReport(r.id, { status, ...(note.trim() ? { note: note.trim() } : {}), action });
      toast('وضعیت گزارش به‌روز شد.', 'success');
      onChanged();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  const closed = r.status === 'resolved' || r.status === 'dismissed';
  return (
    <li>
      <Card className="flex flex-col gap-3 p-4" data-testid="report-card">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={TONE[r.status]}>{r.statusLabelFa}</Badge>
          <span className="font-bold">{r.reasonLabelFa}</span>
          <span className="text-sm text-fg-muted">
            {TARGET_LABELS[r.targetType]} · <code dir="ltr" className="text-xs">{r.targetId.slice(0, 8)}</code>
          </span>
          <span className="ms-auto text-xs text-fg-muted">{faDateTime(r.createdAt)}</span>
        </div>
        {r.description ? <p className="whitespace-pre-line text-sm leading-7">{r.description}</p> : null}
        {r.reporterContact ? <p className="text-xs text-fg-muted">تماس گزارش‌دهنده: <span dir="ltr">{r.reporterContact}</span></p> : null}
        {r.resolutionNote ? <p className="rounded-lg bg-surface-muted/70 px-3 py-2 text-sm">یادداشت: {r.resolutionNote}</p> : null}
        {!closed ? (
          <>
            <Textarea aria-label="یادداشت رسیدگی" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="یادداشت رسیدگی (اختیاری)" />
            <div className="flex flex-wrap gap-2">
              {r.status === 'open' ? (
                <Button size="sm" variant="outline" loading={busy} onClick={() => void act('reviewing')}>
                  در حال بررسی
                </Button>
              ) : null}
              <Button size="sm" variant="danger" loading={busy} onClick={() => void act('resolved', 'takedown')}>
                حذف محتوا و بستن
              </Button>
              <Button size="sm" loading={busy} onClick={() => void act('resolved')}>
                رسیدگی شد
              </Button>
              <Button size="sm" variant="ghost" loading={busy} onClick={() => void act('dismissed')}>
                رد گزارش
              </Button>
            </div>
          </>
        ) : null}
      </Card>
    </li>
  );
}

export function ReportsPage() {
  const apis = useApis();
  const [status, setStatus] = useState<AbuseStatus>('open');
  const res = useResource(() => apis.admin.reports({ status }), [status, apis]);
  const counts = res.data?.counts ?? {};
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={<Badge tone="danger">مدیریت</Badge>} title="صف گزارش‌های تخلف" description="رسیدگی طبق سیاست محتوا؛ حذف محتوا با ثبت یادداشت" />
      <Tabs
        label="وضعیت گزارش"
        value={status}
        onChange={setStatus}
        options={(['open', 'reviewing', 'resolved', 'dismissed'] as const).map((s) => ({
          value: s,
          label: { open: 'باز', reviewing: 'در حال بررسی', resolved: 'رسیدگی‌شده', dismissed: 'ردشده' }[s],
          ...(counts[s] !== undefined ? { count: counts[s] } : {}),
        }))}
      />
      {res.error ? <Alert tone="danger">{res.error}</Alert> : null}
      {res.loading && !res.data ? (
        <Skeleton className="h-40 w-full" />
      ) : res.data?.items.length ? (
        <ul className="flex flex-col gap-3">
          {res.data.items.map((r) => (
            <ReportCard key={r.id} r={r} onChanged={() => void res.reload()} />
          ))}
        </ul>
      ) : (
        <EmptyState icon={<IconFlag size={26} />} title="گزارشی در این وضعیت نیست" body={status === 'open' ? 'همهٔ گزارش‌های رسیده بررسی شده‌اند.' : undefined} />
      )}
    </div>
  );
}
