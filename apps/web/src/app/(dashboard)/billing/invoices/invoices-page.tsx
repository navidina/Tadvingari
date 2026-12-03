'use client';

import Link from 'next/link';
import { useResource } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { faDate, toman } from '@/components/ui/format';
import { IconReceipt } from '@/components/ui/icons';
import { tdClass, thClass } from '@/components/ui/misc';
import { Alert, Card, EmptyState, LinkButton, PageHeader, Skeleton } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { toPersianDigits } from '@tadvingari/shared';
import { StackTable } from '@/components/ui/stack-table';

export function InvoicesPage() {
  const apis = useApis();
  const { teamId } = useWorkspace();
  const res = useResource(() => apis.billing.invoices(teamId), [teamId, apis]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="فاکتورها"
        description="فاکتور رسمی هر پرداخت؛ قابل چاپ و ارائه به حسابداری."
        actions={
          <LinkButton href="/settings#legal" variant="outline">
            اطلاعات حقوقی خریدار
          </LinkButton>
        }
      />
      {res.error ? <Alert tone="danger">{res.error}</Alert> : null}
      <Card className="p-0">
        {res.loading && !res.data ? (
          <Skeleton className="m-5 h-40" />
        ) : res.data?.items.length ? (
          <div className="relative overflow-x-auto max-sm:px-3">
            <StackTable>
              <thead>
                <tr>
                  <th className={thClass}>شماره</th>
                  <th className={thClass}>شرح</th>
                  <th className={thClass}>مبلغ کل</th>
                  <th className={cn(thClass, 'hidden sm:table-cell')}>خریدار</th>
                  <th className={thClass}>تاریخ</th>
                  <th className={thClass}>
                    <span className="sr-only">عملیات</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {res.data.items.map((inv) => (
                  <tr key={inv.id} data-testid="invoice-row">
                    <td className={cn(tdClass, 'font-bold')}>
                      <Link href={`/billing/invoices/${inv.id}`} className="hover:text-brand-600">
                        {toPersianDigits(inv.number)}
                      </Link>
                    </td>
                    <td className={cn(tdClass, 'max-w-[9rem] truncate sm:max-w-[14rem]')}>{inv.items[0]?.descriptionFa ?? '—'}</td>
                    <td className={tdClass}>{toman(inv.totalRial)}</td>
                    <td className={cn(tdClass, 'hidden text-fg-muted sm:table-cell')}>{inv.buyer?.name ?? 'شخص حقیقی'}</td>
                    <td className={cn(tdClass, 'text-fg-muted')}>{faDate(inv.issuedAt)}</td>
                    <td className={tdClass}>
                      <Link href={`/billing/invoices/${inv.id}`} className="font-bold text-brand-600 dark:text-brand-300">
                        مشاهده و چاپ
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </div>
        ) : (
          <EmptyState className="m-5" icon={<IconReceipt size={24} />} title="هنوز فاکتوری صادر نشده" body="پس از هر پرداخت موفق، فاکتور اینجا نمایش داده می‌شود." />
        )}
      </Card>
    </div>
  );
}
