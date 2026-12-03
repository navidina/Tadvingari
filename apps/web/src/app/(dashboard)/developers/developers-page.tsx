'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { API_KEY_SCOPES, type ApiKeyScope } from '@tadvingari/shared';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { faDate, faNum, faRelative } from '@/components/ui/format';
import { IconCode, IconKey, IconPlus } from '@/components/ui/icons';
import { CopyField, TableWrap, tdClass, thClass } from '@/components/ui/misc';
import { Modal, useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, LinkButton, PageHeader, Select, Skeleton } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import type { CreatedApiKey } from '@/lib/api/teams';
import { StackTable } from '@/components/ui/stack-table';

const SCOPE_FALLBACK_FA: Record<ApiKeyScope, string> = {
  render: 'ساخت رندر',
  'templates:read': 'خواندن قالب‌ها',
  'assets:write': 'بارگذاری فایل',
  'jobs:read': 'وضعیت کارها',
};

function CreateKey({ teamId, onCreated }: { teamId: string; onCreated: (k: CreatedApiKey) => void }) {
  const apis = useApis();
  const scopes = useResource(() => apis.apiKeys.scopes(), [apis]);
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<ApiKeyScope[] | null>(null);
  const [expires, setExpires] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = scopes.data?.items ?? API_KEY_SCOPES.map((s) => ({ scope: s, labelFa: SCOPE_FALLBACK_FA[s], default: s !== 'assets:write' }));
  const selected = chosen ?? list.filter((s) => s.default).map((s) => s.scope);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return setError('یک نام برای کلید بنویسید (مثلاً «فروشگاه اصلی»).');
    if (!selected.length) return setError('حداقل یک دسترسی انتخاب کنید.');
    setBusy(true);
    setError(null);
    try {
      const created = await apis.apiKeys.create(teamId, { name: name.trim(), scopes: selected, ...(expires !== '0' ? { expiresInDays: Number(expires) } : {}) });
      onCreated(created);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="نام کلید" htmlFor="key-name">
        <Input id="key-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="مثلاً ربات تلگرام فروشگاه" />
      </Field>
      <fieldset>
        <legend className="mb-2 text-sm font-bold">دسترسی‌ها</legend>
        <div className="flex flex-col gap-2">
          {list.map((s) => (
            <label key={s.scope} className="flex items-center gap-3 rounded-xl border border-border px-3 py-2.5 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-brand-600)]"
                checked={selected.includes(s.scope)}
                onChange={(e) => setChosen(e.target.checked ? [...selected, s.scope] : selected.filter((x) => x !== s.scope))}
              />
              <span className="flex-1">{s.labelFa}</span>
              <code className="text-xs text-fg-muted" dir="ltr">
                {s.scope}
              </code>
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="انقضا" htmlFor="key-exp">
        <Select id="key-exp" value={expires} onChange={(e) => setExpires(e.target.value)}>
          <option value="0">بدون انقضا</option>
          <option value="30">۳۰ روز</option>
          <option value="90">۹۰ روز</option>
          <option value="365">یک سال</option>
        </Select>
      </Field>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button type="submit" loading={busy}>
        ساخت کلید
      </Button>
    </form>
  );
}

export function DevelopersPage() {
  const apis = useApis();
  const { teamId, team, teams, setTeamId } = useWorkspace();
  const { toast, confirm } = useFeedback();
  const [showRevoked, setShowRevoked] = useState(false);
  const keys = useResource(() => apis.apiKeys.list(teamId ?? '', showRevoked), [teamId, showRevoked, apis], { enabled: Boolean(teamId) });
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedApiKey | null>(null);

  const header = (
    <PageHeader
      title="API و توسعه‌دهندگان"
      description="از فروشگاه، CRM یا ربات خودتان با قالب‌های تدوین‌گر ویدیو بسازید."
      actions={
        <LinkButton href="/developers/docs" variant="outline">
          <IconCode size={16} /> مستندات API
        </LinkButton>
      }
    />
  );

  if (!teamId) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <EmptyState
          icon={<IconKey size={26} />}
          title="کلیدهای API متعلق به تیم است"
          body={teams.length ? 'فضای کاری یکی از تیم‌هایتان را انتخاب کنید.' : 'ابتدا یک تیم بسازید و آن را به پلن کسب‌وکار ارتقا دهید.'}
          action={
            teams.length ? (
              <div className="flex flex-wrap justify-center gap-2">
                {teams.map((t) => (
                  <Button key={t.id} variant="outline" onClick={() => setTeamId(t.id)}>
                    {t.name}
                  </Button>
                ))}
              </div>
            ) : (
              <LinkButton href="/team?create=1">ساخت تیم</LinkButton>
            )
          }
        />
      </div>
    );
  }

  if (keys.errorCode === 'PLAN_REQUIRED') {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <EmptyState
          icon={<IconKey size={26} />}
          title="API در پلن کسب‌وکار"
          body={`برای ساخت کلید API، تیم «${team?.name ?? ''}» را به پلن کسب‌وکار ارتقا دهید.`}
          action={<LinkButton href="/billing?plan=business" variant="accent">ارتقا به کسب‌وکار</LinkButton>}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      <div className="grid gap-4 md:grid-cols-3">
        {[
          { t: '۱. کلید بسازید', b: 'کلید فقط یک بار نمایش داده می‌شود؛ در جای امن نگه دارید.' },
          { t: '۲. رندر درخواست دهید', b: 'POST /v1/public/renders با شناسهٔ قالب و پارامترها.' },
          { t: '۳. خروجی بگیرید', b: 'وضعیت را بپرسید یا وب‌هوک امضاشده دریافت کنید.' },
        ].map((s) => (
          <Card key={s.t} className="p-4">
            <p className="font-bold">{s.t}</p>
            <p className="mt-1 text-sm text-fg-muted">{s.b}</p>
          </Card>
        ))}
      </div>
      <Card className="p-5">
        <CardHeader
          title={`کلیدهای تیم «${team?.name ?? ''}»`}
          actions={
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-fg-muted">
                <input type="checkbox" checked={showRevoked} onChange={(e) => setShowRevoked(e.target.checked)} /> نمایش لغوشده‌ها
              </label>
              <Button size="sm" onClick={() => setCreating(true)} data-testid="create-api-key">
                <IconPlus size={16} /> کلید جدید
              </Button>
            </div>
          }
        />
        {keys.error ? <Alert tone="danger" className="mt-4">{keys.error}</Alert> : null}
        {keys.loading && !keys.data ? (
          <Skeleton className="mt-4 h-32 w-full" />
        ) : keys.data?.items.length ? (
          <TableWrap className="mt-4">
            <StackTable>
              <thead>
                <tr>
                  <th className={thClass}>نام</th>
                  <th className={thClass}>کلید</th>
                  <th className={thClass}>دسترسی</th>
                  <th className={thClass}>آخرین استفاده</th>
                  <th className={thClass}>انقضا</th>
                  <th className={thClass}>
                    <span className="sr-only">عملیات</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {keys.data.items.map((k) => (
                  <tr key={k.id} className={cn(k.revokedAt && 'opacity-55')} data-testid="api-key-row">
                    <td className={cn(tdClass, 'font-bold')}>{k.name}</td>
                    <td className={tdClass}>
                      <code dir="ltr" className="rounded bg-surface-muted px-1.5 py-0.5 text-xs">
                        {k.prefix}…
                      </code>
                    </td>
                    <td className={tdClass}>
                      <div className="flex flex-wrap gap-1">
                        {k.scopes.map((s) => (
                          <Badge key={s}>{SCOPE_FALLBACK_FA[s] ?? s}</Badge>
                        ))}
                      </div>
                    </td>
                    <td className={cn(tdClass, 'text-fg-muted')}>{k.lastUsedAt ? faRelative(k.lastUsedAt) : 'هرگز'}</td>
                    <td className={cn(tdClass, 'text-fg-muted')}>{k.revokedAt ? <Badge tone="danger">لغو شده</Badge> : k.expiresAt ? faDate(k.expiresAt) : '—'}</td>
                    <td className={tdClass}>
                      {!k.revokedAt ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-danger"
                          onClick={async () => {
                            if (!(await confirm({ title: `لغو کلید «${k.name}»؟`, body: 'درخواست‌هایی که با این کلید ارسال شوند فوراً رد می‌شوند. این کار برگشت‌پذیر نیست.', confirmLabel: 'لغو کلید', danger: true }))) return;
                            try {
                              await apis.apiKeys.revoke(teamId, k.id);
                              toast('کلید لغو شد.', 'success');
                              await keys.reload();
                            } catch (err) {
                              toast(errorText(err), 'error');
                            }
                          }}
                        >
                          لغو
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </TableWrap>
        ) : (
          <EmptyState className="mt-4" icon={<IconKey size={24} />} title="هنوز کلیدی نساخته‌اید" />
        )}
      </Card>
      <p className="text-sm text-fg-muted">
        محدودیت نرخ: {faNum(30)} رندر در دقیقه برای هر کلید. جزئیات در{' '}
        <Link href="/developers/docs" className="font-bold text-brand-600 dark:text-brand-300">
          مستندات
        </Link>
        .
      </p>

      <Modal open={creating && !created} onClose={() => setCreating(false)} title="ساخت کلید API" size="sm">
        <CreateKey
          teamId={teamId}
          onCreated={(c) => {
            setCreated(c);
            void keys.reload();
          }}
        />
      </Modal>
      <Modal
        open={Boolean(created)}
        onClose={() => {
          setCreated(null);
          setCreating(false);
        }}
        title="کلید ساخته شد"
        size="md"
        testId="api-key-created"
        dismissible={false}
      >
        {created ? (
          <div className="flex flex-col gap-4">
            <Alert tone="warning" title="فقط همین یک بار نمایش داده می‌شود">
              {created.messageFa}
            </Alert>
            <div>
              <p className="mb-1.5 text-sm font-bold">کلید API</p>
              <CopyField value={created.key} testId="api-key-value" />
            </div>
            <div>
              <p className="mb-1.5 text-sm font-bold">رمز امضای وب‌هوک</p>
              <CopyField value={created.webhookSecret} />
            </div>
            <Button
              onClick={() => {
                setCreated(null);
                setCreating(false);
              }}
            >
              ذخیره کردم
            </Button>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
