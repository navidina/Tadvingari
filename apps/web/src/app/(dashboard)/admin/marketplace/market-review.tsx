'use client';

import { useState } from 'react';
import { OCCASION_LABELS_FA, TEMPLATE_CATEGORY_LABELS_FA } from '@tadvingari/shared';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis } from '@/components/account/workspace';
import { faDateTime, faNum, toman } from '@/components/ui/format';
import { IconStore } from '@/components/ui/icons';
import { Modal, useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Skeleton, Tabs, Textarea } from '@/components/ui/primitives';
import type { MarketplaceTemplateFull, PayoutView } from '@/lib/api/marketplace';

function ReviewItem({ t, onChanged }: { t: MarketplaceTemplateFull; onChanged: () => void }) {
  const apis = useApis();
  const { toast } = useFeedback();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [viewing, setViewing] = useState(false);
  const source = useResource(() => apis.marketplace.source(t.id), [t.id, apis], { enabled: viewing });
  const approve = async () => {
    try {
      await apis.marketplace.approve(t.id);
      toast('قالب منتشر شد.', 'success');
      onChanged();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };
  return (
    <li>
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">{t.meta.nameFa}</span>
          <Badge tone="brand">{TEMPLATE_CATEGORY_LABELS_FA[t.meta.category]}</Badge>
          {t.meta.occasion ? <Badge tone="accent">{OCCASION_LABELS_FA[t.meta.occasion]}</Badge> : null}
          <span className="ms-auto text-sm">{faNum(t.priceTokens)} توکن</span>
        </div>
        <p className="text-sm text-fg-muted">{t.meta.descriptionFa}</p>
        <p className="text-xs text-fg-muted">
          <code dir="ltr">{t.templateId}</code> · ارسال {faDateTime(t.updatedAt)} · {t.hasSource ? 'دارای فایل HTML' : 'بدون فایل منبع'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={approve}>
            تأیید و انتشار
          </Button>
          <Button size="sm" variant="ghost" className="text-danger" onClick={() => setRejecting(true)}>
            رد
          </Button>
          {t.hasSource ? (
            <Button size="sm" variant="outline" onClick={() => setViewing(true)}>
              مشاهدهٔ کد
            </Button>
          ) : null}
        </div>
      </Card>
      <Modal open={rejecting} onClose={() => setRejecting(false)} title={`رد «${t.meta.nameFa}»`} size="sm">
        <form
          className="flex flex-col gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (reason.trim().length < 3) return toast('دلیل رد را بنویسید.', 'error');
            try {
              await apis.marketplace.reject(t.id, reason.trim());
              setRejecting(false);
              toast('قالب رد شد و به طراح اطلاع داده می‌شود.', 'success');
              onChanged();
            } catch (err) {
              toast(errorText(err), 'error');
            }
          }}
        >
          <Field label="دلیل (برای طراح نمایش داده می‌شود)" htmlFor={`rej-${t.id}`}>
            <Textarea id={`rej-${t.id}`} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
          </Field>
          <Button type="submit" variant="danger">
            رد قالب
          </Button>
        </form>
      </Modal>
      <Modal open={viewing} onClose={() => setViewing(false)} title="کد منبع قالب" size="lg">
        {source.data ? (
          <pre dir="ltr" className="max-h-[60vh] overflow-auto rounded-xl bg-[#140b33] p-4 text-xs leading-6 text-slate-100">
            {source.data.sourceHtml ?? '—'}
          </pre>
        ) : source.error ? (
          <Alert tone="danger">{source.error}</Alert>
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
      </Modal>
    </li>
  );
}

function PayoutRow({ p, onChanged }: { p: PayoutView; onChanged: () => void }) {
  const apis = useApis();
  const { toast } = useFeedback();
  const [ref, setRef] = useState('');
  const act = async (action: 'approved' | 'rejected' | 'paid') => {
    try {
      await apis.marketplace.processPayout(p.id, { action, ...(action === 'paid' && ref.trim() ? { bankReference: ref.trim() } : {}) });
      toast('درخواست به‌روز شد.', 'success');
      onChanged();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3 text-sm">
      <span className="font-bold">{toman(p.amountRial)}</span>
      <span>{p.accountHolder}</span>
      <code dir="ltr" className="text-xs text-fg-muted">
        {p.iban}
      </code>
      <span className="text-xs text-fg-muted">{faDateTime(p.createdAt)}</span>
      <div className="ms-auto flex flex-wrap items-center gap-2">
        {p.status === 'requested' ? (
          <>
            <Button size="sm" onClick={() => void act('approved')}>
              تأیید
            </Button>
            <Button size="sm" variant="ghost" className="text-danger" onClick={() => void act('rejected')}>
              رد
            </Button>
          </>
        ) : p.status === 'approved' ? (
          <>
            <Input aria-label="کد پیگیری واریز" dir="ltr" className="h-9 w-40" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="کد پیگیری" />
            <Button size="sm" onClick={() => void act('paid')}>
              ثبت واریز
            </Button>
          </>
        ) : (
          <Badge tone={p.status === 'paid' ? 'success' : 'danger'}>{p.status === 'paid' ? 'واریز شد' : 'رد شد'}</Badge>
        )}
      </div>
    </li>
  );
}

export function MarketReviewPage() {
  const apis = useApis();
  const [tab, setTab] = useState<'review' | 'payouts'>('review');
  const queue = useResource(() => apis.marketplace.reviewQueue(), [apis]);
  const payouts = useResource(() => apis.marketplace.adminPayouts(), [apis], { enabled: tab === 'payouts' });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={<Badge tone="danger">مدیریت</Badge>} title="بررسی بازارچه" description="صف بررسی قالب‌های طراحان و تسویهٔ درآمدها" />
      <Tabs
        label="بخش"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'review', label: 'صف بررسی', ...(queue.data ? { count: queue.data.items.length } : {}) },
          { value: 'payouts', label: 'تسویه‌ها' },
        ]}
      />
      {tab === 'review' ? (
        queue.error ? (
          <Alert tone="danger">{queue.error}</Alert>
        ) : !queue.data ? (
          <Skeleton className="h-40 w-full" />
        ) : queue.data.items.length ? (
          <ul className="flex flex-col gap-3">
            {queue.data.items.map((t) => (
              <ReviewItem key={t.id} t={t} onChanged={() => void queue.reload()} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={<IconStore size={26} />} title="قالبی در صف بررسی نیست" />
        )
      ) : (
        <Card className="p-5">
          <CardHeader title="درخواست‌های تسویهٔ طراحان" />
          {payouts.error ? <Alert tone="danger">{payouts.error}</Alert> : null}
          {payouts.data?.items.length ? (
            <ul className="mt-3 flex flex-col gap-2">
              {payouts.data.items.map((p) => (
                <PayoutRow key={p.id} p={p} onChanged={() => void payouts.reload()} />
              ))}
            </ul>
          ) : payouts.data ? (
            <p className="mt-3 text-sm text-fg-muted">درخواستی ثبت نشده است.</p>
          ) : (
            <Skeleton className="mt-3 h-24 w-full" />
          )}
        </Card>
      )}
    </div>
  );
}
