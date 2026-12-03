'use client';

import { useState, type FormEvent } from 'react';
import { JOB_STATUS_LABELS_FA, JOB_TYPE_LABELS_FA, PLAN_IDS, PLANS, toEnglishDigits, type PlanId } from '@tadvingari/shared';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis } from '@/components/account/workspace';
import { faDate, faNum, faRelative, toman } from '@/components/ui/format';
import { IconSearch } from '@/components/ui/icons';
import { TableWrap, tdClass, thClass } from '@/components/ui/misc';
import { Modal, useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, Field, Input, KeyValue, PageHeader, Select, Skeleton } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import type { AdminUserRow } from '@/lib/api/admin';
import { StackTable } from '@/components/ui/stack-table';

function UserDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const apis = useApis();
  const { toast, confirm } = useFeedback();
  const res = useResource(() => apis.admin.user(id), [id, apis]);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);

  if (res.error) return <Alert tone="danger">{res.error}</Alert>;
  if (!res.data) return <Skeleton className="h-64 w-full" />;
  const d = res.data;

  const update = async (body: Parameters<typeof apis.admin.updateUser>[1], ok: string) => {
    try {
      const r = await apis.admin.updateUser(id, body);
      res.setData(r);
      toast(ok, 'success');
      onChanged();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  const adjust = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(toEnglishDigits(amount.trim()).replace(/[−–]/g, '-'));
    if (!Number.isInteger(n) || n === 0) return toast('مقدار توکن باید عدد صحیح غیرصفر باشد (منفی برای کسر).', 'error');
    if (reason.trim().length < 3) return toast('دلیل تغییر را بنویسید.', 'error');
    if (!(await confirm({ title: `${n > 0 ? 'افزودن' : 'کسر'} ${faNum(Math.abs(n))} توکن؟`, body: `کاربر: ${d.user.name ?? d.user.phone}` }))) return;
    setBusy(true);
    try {
      const exp = Number(toEnglishDigits(expires));
      const r = await apis.admin.adjustTokens(id, { amount: n, reason: reason.trim(), ...(n > 0 && exp > 0 ? { expiresInDays: exp } : {}), idempotencyKey: `admin-ui-${id}-${Date.now()}` });
      toast(`موجودی جدید: ${faNum(r.available)} توکن`, 'success');
      setAmount('');
      setReason('');
      await res.reload();
      onChanged();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-2 sm:grid-cols-2">
        <KeyValue label="موبایل" value={<span dir="ltr">{d.user.phone}</span>} />
        <KeyValue label="عضویت" value={faDate(d.user.createdAt)} />
        <KeyValue label="آخرین ورود" value={d.user.lastLoginAt ? faRelative(d.user.lastLoginAt) : '—'} />
        <KeyValue label="پرداخت‌ها" value={`${faNum(d.payments.count)} · ${toman(d.payments.totalRial)}`} />
        <KeyValue label="کیف پول" value={<span data-testid="admin-user-balance">{faNum(d.wallet.available)} توکن</span>} />
        <KeyValue label="تیم‌ها" value={d.teams.length ? d.teams.map((t) => t.name).join('، ') : '—'} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="وضعیت" htmlFor="u-status">
          <Select id="u-status" value={d.user.status === 'deleted' ? 'active' : d.user.status} disabled={d.user.status === 'deleted'} onChange={(e) => void update({ status: e.target.value as 'active' | 'suspended' }, 'وضعیت تغییر کرد.')}>
            <option value="active">فعال</option>
            <option value="suspended">معلق</option>
          </Select>
        </Field>
        <Field label="نقش" htmlFor="u-role">
          <Select id="u-role" value={d.user.role} onChange={(e) => void update({ role: e.target.value as 'user' | 'admin' }, 'نقش تغییر کرد.')}>
            <option value="user">کاربر</option>
            <option value="admin">مدیر</option>
          </Select>
        </Field>
        <Field label="پلن" htmlFor="u-plan">
          <Select id="u-plan" value={d.user.plan} onChange={(e) => void update({ plan: e.target.value as PlanId }, 'پلن تغییر کرد.')}>
            {PLAN_IDS.map((p) => (
              <option key={p} value={p}>
                {PLANS[p].nameFa}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <form onSubmit={adjust} className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <p className="font-bold">تنظیم دستی توکن</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="مقدار (منفی برای کسر)" htmlFor="adj-amount">
            <Input id="adj-amount" dir="ltr" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="50 یا -10" />
          </Field>
          <Field label="انقضا (روز)" htmlFor="adj-exp" optional>
            <Input id="adj-exp" dir="ltr" inputMode="numeric" value={expires} onChange={(e) => setExpires(e.target.value)} placeholder="365" />
          </Field>
          <Field label="دلیل" htmlFor="adj-reason">
            <Input id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="جبران خطای رندر" />
          </Field>
        </div>
        <Button type="submit" loading={busy} className="self-start" data-testid="adjust-tokens">
          ثبت تغییر توکن
        </Button>
      </form>
      {d.recentJobs.length ? (
        <div>
          <p className="mb-2 text-sm font-bold">کارهای اخیر</p>
          <ul className="flex flex-col gap-1.5 text-sm">
            {d.recentJobs.map((j) => (
              <li key={j.id} className="flex justify-between gap-2 rounded-lg bg-surface-muted/60 px-3 py-1.5">
                <span>{JOB_TYPE_LABELS_FA[j.type]}</span>
                <span className="text-fg-muted">{JOB_STATUS_LABELS_FA[j.status]}</span>
                <span className="text-fg-muted">{faRelative(j.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function UsersPage() {
  const apis = useApis();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [extra, setExtra] = useState<AdminUserRow[]>([]);
  const [before, setBefore] = useState<string | null>(null);
  const [selected, setSelected] = useState<AdminUserRow | null>(null);
  const res = useResource(async () => {
    const r = await apis.admin.users({ q: query ? toEnglishDigits(query) : undefined, status: status || undefined });
    setExtra([]);
    setBefore(r.nextBefore);
    return r.items;
  }, [query, status, apis]);
  const rows = [...(res.data ?? []), ...extra];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={<Badge tone="danger">مدیریت</Badge>} title="کاربران" description="جست‌وجو با نام، موبایل یا ایمیل؛ تنظیم توکن، پلن و وضعیت" />
      <div className="flex flex-col gap-3 sm:flex-row">
        <form
          role="search"
          className="relative flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
          }}
        >
          <label htmlFor="admin-user-q" className="sr-only">
            جست‌وجوی کاربر
          </label>
          <IconSearch size={17} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-fg-muted" />
          <Input id="admin-user-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="۰۹۱۲… یا نام" className="ps-9" />
        </form>
        <Select aria-label="وضعیت" value={status} onChange={(e) => setStatus(e.target.value)} className="sm:w-40">
          <option value="">همهٔ وضعیت‌ها</option>
          <option value="active">فعال</option>
          <option value="suspended">معلق</option>
          <option value="deleted">حذف‌شده</option>
        </Select>
      </div>
      {res.error ? <Alert tone="danger">{res.error}</Alert> : null}
      <Card className="p-5">
        {res.loading && !res.data ? (
          <Skeleton className="h-60 w-full" />
        ) : (
          <TableWrap>
            <StackTable>
              <thead>
                <tr>
                  <th className={thClass}>کاربر</th>
                  <th className={thClass}>پلن</th>
                  <th className={thClass}>توکن</th>
                  <th className={thClass}>وضعیت</th>
                  <th className={thClass}>عضویت</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id} className="cursor-pointer hover:bg-surface-muted/50" onClick={() => setSelected(u)} data-testid="admin-user-row">
                    <td className={tdClass}>
                      <button type="button" className="text-start font-bold hover:text-brand-600" onClick={() => setSelected(u)}>
                        {u.name ?? 'بدون نام'} {u.role === 'admin' ? <Badge tone="danger">مدیر</Badge> : null}
                      </button>
                      <div className="text-xs text-fg-muted" dir="ltr">
                        {u.phone}
                      </div>
                    </td>
                    <td className={tdClass}>{PLANS[u.plan].nameFa}</td>
                    <td className={tdClass}>{u.tokens ? faNum(u.tokens.balance - u.tokens.reserved) : '—'}</td>
                    <td className={tdClass}>
                      <Badge tone={u.status === 'active' ? 'success' : u.status === 'suspended' ? 'warning' : 'neutral'}>{u.status === 'active' ? 'فعال' : u.status === 'suspended' ? 'معلق' : 'حذف‌شده'}</Badge>
                    </td>
                    <td className={cn(tdClass, 'text-fg-muted')}>{faDate(u.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </TableWrap>
        )}
        {res.data && !rows.length ? <p className="py-6 text-center text-sm text-fg-muted">کاربری پیدا نشد.</p> : null}
        {before ? (
          <div className="mt-4 flex justify-center">
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                const r = await apis.admin.users({ q: query || undefined, status: status || undefined, before });
                setExtra((x) => [...x, ...r.items]);
                setBefore(r.nextBefore);
              }}
            >
              موارد بیشتر
            </Button>
          </div>
        ) : null}
      </Card>
      <Modal open={Boolean(selected)} onClose={() => setSelected(null)} title={selected?.name ?? selected?.phone ?? ''} size="lg" testId="admin-user-modal">
        {selected ? <UserDetail id={selected.id} onChanged={() => void res.reload()} /> : null}
      </Modal>
    </div>
  );
}
