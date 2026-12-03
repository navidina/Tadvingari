'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { PLANS, TEAM_ROLE_LABELS_FA, teamRoleAtLeast, type TeamRole } from '@tadvingari/shared';
import { parsePhone, phoneError } from '@/components/account/otp';
import { errorText, useResource } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { faDate, faNum } from '@/components/ui/format';
import { IconBuilding, IconCoin, IconPlus, IconUsers } from '@/components/ui/icons';
import { CopyField } from '@/components/ui/misc';
import { Modal, useFeedback } from '@/components/ui/overlay';
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, LinkButton, Meter, PageHeader, Select, Skeleton } from '@/components/ui/primitives';
import { useAuth } from '@/lib/auth-context';
import type { InvitableRole } from '@/lib/api/teams';

const INVITABLE: InvitableRole[] = ['admin', 'editor', 'viewer'];
const ROLE_HINTS: Record<TeamRole, string> = {
  owner: 'همهٔ دسترسی‌ها، پرداخت و حذف تیم',
  admin: 'مدیریت اعضا، کیت برند، API و شارژ کیف پول',
  editor: 'ساخت و ویرایش پروژه و مصرف توکن تیم',
  viewer: 'فقط مشاهدهٔ پروژه‌ها',
};

function CreateTeam({ onCreated }: { onCreated: (id: string) => void }) {
  const apis = useApis();
  const { reload } = useAuth();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return setError('نام تیم را وارد کنید.');
    setBusy(true);
    setError(null);
    try {
      const { team } = await apis.teams.create(name.trim());
      await reload();
      onCreated(team.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="نام تیم یا کسب‌وکار" htmlFor="team-name" error={error}>
        <Input id="team-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="مثلاً فروشگاه بهار" />
      </Field>
      <Button type="submit" loading={busy}>
        ساخت تیم
      </Button>
    </form>
  );
}

function MyInvites() {
  const apis = useApis();
  const { reload } = useAuth();
  const { setTeamId } = useWorkspace();
  const { toast } = useFeedback();
  const res = useResource(() => apis.teams.myInvites(), [apis]);
  if (!res.data?.items.length) return null;
  return (
    <Card className="p-5">
      <CardHeader title="دعوت‌های شما" description="برای پیوستن به این تیم‌ها دعوت شده‌اید." />
      <ul className="mt-3 flex flex-col gap-2">
        {res.data.items.map((inv) => (
          <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
            <div>
              <p className="font-bold">{inv.teamName}</p>
              <p className="text-xs text-fg-muted">نقش: {inv.roleLabelFa} · تا {faDate(inv.expiresAt)}</p>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const { team } = await apis.teams.acceptInvite(inv.id);
                    await reload();
                    setTeamId(team.id);
                    toast(`به تیم «${team.name}» پیوستید.`, 'success');
                    await res.reload();
                  } catch (err) {
                    toast(errorText(err), 'error');
                  }
                }}
              >
                پذیرفتن
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  await apis.teams.declineInvite(inv.id).catch(() => undefined);
                  await res.reload();
                }}
              >
                رد
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function InviteForm({ teamId, onDone }: { teamId: string; onDone: () => void }) {
  const apis = useApis();
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<InvitableRole>('editor');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; sms: boolean } | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const p = parsePhone(phone);
    if (!p) return setError(phoneError(phone) ?? 'شماره معتبر نیست.');
    setBusy(true);
    setError(null);
    try {
      const r = await apis.teams.invite(teamId, p, role);
      setLink({ url: r.inviteUrl, sms: r.smsSent });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  if (link) {
    return (
      <div className="flex flex-col gap-3">
        <Alert tone="success">{link.sms ? 'دعوت‌نامه پیامک شد. این پیوند را هم می‌توانید مستقیم بفرستید:' : 'دعوت ساخته شد. این پیوند را برای همکارتان بفرستید:'}</Alert>
        <CopyField value={link.url} label="کپی پیوند دعوت" />
        <Button variant="outline" onClick={() => { setLink(null); setPhone(''); }}>
          دعوت نفر بعدی
        </Button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="شمارهٔ موبایل همکار" htmlFor="invite-phone" error={error}>
        <Input id="invite-phone" type="tel" inputMode="numeric" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0912 345 6789" />
      </Field>
      <Field label="نقش" htmlFor="invite-role" hint={ROLE_HINTS[role]}>
        <Select id="invite-role" value={role} onChange={(e) => setRole(e.target.value as InvitableRole)}>
          {INVITABLE.map((r) => (
            <option key={r} value={r}>
              {TEAM_ROLE_LABELS_FA[r]}
            </option>
          ))}
        </Select>
      </Field>
      <Button type="submit" loading={busy}>
        ارسال دعوت
      </Button>
    </form>
  );
}

function TeamDetailView({ teamId }: { teamId: string }) {
  const apis = useApis();
  const { user, reload } = useAuth();
  const { setTeamId } = useWorkspace();
  const { toast, confirm } = useFeedback();
  const detail = useResource(() => apis.teams.detail(teamId), [teamId, apis]);
  const wallet = useResource(() => apis.teams.wallet(teamId), [teamId, apis]);
  const [inviting, setInviting] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  if (detail.error) return <Alert tone="danger">{detail.error}</Alert>;
  if (!detail.data) return <Skeleton className="h-80 w-full rounded-2xl" />;
  const d = detail.data;
  const canManage = teamRoleAtLeast(d.role, 'admin');
  const isOwner = d.role === 'owner';
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok, 'success');
      await detail.reload();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {!d.capacity.teamsEnabled ? (
        <Alert tone="warning" title="امکانات تیمی در پلن کسب‌وکار فعال است" action={<LinkButton href="/billing?plan=business" size="sm" variant="accent">ارتقا</LinkButton>}>
          برای دعوت اعضا، کیف پول مشترک، کیت برند و API، تیم را به پلن کسب‌وکار ارتقا دهید.
        </Alert>
      ) : null}
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="flex flex-col gap-2 p-5 md:col-span-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-3">
              <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-accent-400 to-accent-600 text-white">
                <IconBuilding size={24} />
              </span>
              <div>
                <h2 className="text-xl font-black">{d.team.name}</h2>
                <p className="text-sm text-fg-muted">
                  پلن {PLANS[d.team.plan].nameFa} · نقش شما: {d.roleLabelFa}
                </p>
              </div>
            </div>
            {isOwner ? (
              <Button variant="ghost" size="sm" onClick={() => setRenaming(d.team.name)}>
                تغییر نام
              </Button>
            ) : null}
          </div>
          <Meter className="mt-3" label="ظرفیت اعضا" value={d.capacity.members + d.capacity.pendingInvites} max={d.capacity.maxMembers} detail={`${faNum(d.capacity.members)} عضو + ${faNum(d.capacity.pendingInvites)} دعوت از ${faNum(d.capacity.maxMembers)}`} />
        </Card>
        <Card className="flex flex-col gap-2 p-5" data-testid="team-wallet">
          <p className="flex items-center gap-2 text-sm text-fg-muted">
            <IconCoin size={18} /> کیف پول مشترک
          </p>
          <p className="text-3xl font-black">{wallet.data ? faNum(wallet.data.available) : '…'}</p>
          <p className="text-xs text-fg-muted">{wallet.data?.canSpend ? 'شما می‌توانید از این کیف پول مصرف کنید.' : 'برای مصرف، نقش ویرایشگر یا بالاتر لازم است.'}</p>
          {wallet.data?.canTopUp ? (
            <LinkButton href="/wallet" size="sm" variant="outline" className="mt-auto" onClick={() => setTeamId(teamId)}>
              شارژ کیف پول تیم
            </LinkButton>
          ) : null}
        </Card>
      </div>

      <Card className="p-5">
        <CardHeader
          title={`اعضا (${faNum(d.members.length)})`}
          actions={
            canManage && d.capacity.teamsEnabled ? (
              <Button size="sm" onClick={() => setInviting(true)}>
                <IconPlus size={16} /> دعوت عضو
              </Button>
            ) : null
          }
        />
        <ul className="mt-4 divide-y divide-border">
          {d.members.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center gap-3 py-3" data-testid="team-member">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-100 font-black text-brand-700 dark:bg-brand-900/50 dark:text-brand-200">{m.name?.trim()[0] ?? '؟'}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">
                  {m.name ?? 'بدون نام'} {m.userId === user?.id ? <span className="text-xs font-medium text-fg-muted">(شما)</span> : null}
                </p>
                <p className="ltr-nums text-xs text-fg-muted" dir="ltr">
                  {m.phoneMasked}
                </p>
              </div>
              {canManage && m.role !== 'owner' && m.userId !== user?.id ? (
                <div className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={`role-${m.userId}`}>
                    نقش {m.name}
                  </label>
                  <Select id={`role-${m.userId}`} value={m.role} className="h-9 w-32" onChange={(e) => void run(() => apis.teams.changeRole(teamId, m.userId, e.target.value as InvitableRole), 'نقش تغییر کرد.')}>
                    {INVITABLE.map((r) => (
                      <option key={r} value={r}>
                        {TEAM_ROLE_LABELS_FA[r]}
                      </option>
                    ))}
                  </Select>
                  {isOwner ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        if (await confirm({ title: `انتقال مالکیت به ${m.name ?? 'این عضو'}؟`, body: 'شما مدیر تیم می‌شوید و مالکیت و پرداخت‌ها به این عضو منتقل می‌شود.', confirmLabel: 'انتقال مالکیت', danger: true })) {
                          await run(() => apis.teams.transferOwnership(teamId, m.userId), 'مالکیت منتقل شد.');
                          await reload();
                        }
                      }}
                    >
                      مالک کن
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-danger"
                    onClick={async () => {
                      if (await confirm({ title: `حذف ${m.name ?? 'عضو'} از تیم؟`, confirmLabel: 'حذف', danger: true })) await run(() => apis.teams.removeMember(teamId, m.userId), 'عضو حذف شد.');
                    }}
                  >
                    حذف
                  </Button>
                </div>
              ) : (
                <Badge tone={m.role === 'owner' ? 'accent' : 'neutral'}>{m.roleLabelFa}</Badge>
              )}
            </li>
          ))}
        </ul>
        {d.invites.filter((i) => i.status === 'pending').length ? (
          <>
            <h3 className="mt-5 text-sm font-bold text-fg-muted">دعوت‌های در انتظار</h3>
            <ul className="mt-2 flex flex-col gap-2">
              {d.invites
                .filter((i) => i.status === 'pending')
                .map((i) => (
                  <li key={i.id} className="flex items-center justify-between gap-3 rounded-xl bg-surface-muted/60 px-3 py-2 text-sm">
                    <span className="ltr-nums" dir="ltr">
                      {i.phoneMasked}
                    </span>
                    <span className="text-fg-muted">{TEAM_ROLE_LABELS_FA[i.role]} · تا {faDate(i.expiresAt)}</span>
                    {canManage ? (
                      <button type="button" className="font-bold text-danger" onClick={() => void run(() => apis.teams.revokeInvite(teamId, i.id), 'دعوت لغو شد.')}>
                        لغو
                      </button>
                    ) : null}
                  </li>
                ))}
            </ul>
          </>
        ) : null}
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          { href: '/brand', title: 'کیت برند', body: 'لوگو، رنگ‌ها و فونت تیم' },
          { href: '/developers', title: 'API و وب‌هوک', body: 'ساخت انبوه ویدیو از سامانهٔ خودتان' },
          { href: '/billing', title: 'اشتراک تیم', body: 'پلن، پرداخت‌ها و فاکتورها' },
        ].map((l) => (
          <Link key={l.href} href={l.href} onClick={() => setTeamId(teamId)} className="rounded-2xl border border-border bg-surface p-4 transition hover:border-brand-300">
            <p className="font-bold">{l.title}</p>
            <p className="mt-0.5 text-xs text-fg-muted">{l.body}</p>
          </Link>
        ))}
      </div>

      {!isOwner ? (
        <div>
          <Button
            variant="ghost"
            className="text-danger"
            onClick={async () => {
              if (!(await confirm({ title: `خروج از تیم «${d.team.name}»؟`, confirmLabel: 'خروج', danger: true }))) return;
              try {
                await apis.teams.leave(teamId);
                setTeamId(null);
                await reload();
                toast('از تیم خارج شدید.', 'success');
              } catch (err) {
                toast(errorText(err), 'error');
              }
            }}
          >
            خروج از تیم
          </Button>
        </div>
      ) : null}

      <Modal open={inviting} onClose={() => setInviting(false)} title="دعوت عضو جدید" size="sm">
        <InviteForm teamId={teamId} onDone={() => void detail.reload()} />
      </Modal>
      <Modal open={renaming !== null} onClose={() => setRenaming(null)} title="تغییر نام تیم" size="sm">
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!renaming?.trim()) return;
            await run(() => apis.teams.rename(teamId, renaming.trim()), 'نام تیم تغییر کرد.');
            await reload();
            setRenaming(null);
          }}
        >
          <Field label="نام تیم" htmlFor="rename-team">
            <Input id="rename-team" value={renaming ?? ''} onChange={(e) => setRenaming(e.target.value)} maxLength={80} />
          </Field>
          <Button type="submit">ذخیره</Button>
        </form>
      </Modal>
    </div>
  );
}

export function TeamPage() {
  const { teamId, teams, setTeamId } = useWorkspace();
  const params = useSearchParams();
  const [creating, setCreating] = useState(params.get('create') === '1');
  const selected = teamId ?? (teams.length === 1 ? (teams[0]?.id ?? null) : null);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="تیم"
        description="اعضا، نقش‌ها و کیف پول مشترک برای کسب‌وکارها و آژانس‌ها."
        actions={
          <Button variant="outline" onClick={() => setCreating(true)}>
            <IconPlus size={16} /> تیم جدید
          </Button>
        }
      />
      <MyInvites />
      {teams.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="انتخاب تیم">
          {teams.map((t) => (
            <button key={t.id} type="button" onClick={() => setTeamId(t.id)} aria-pressed={selected === t.id} className={selected === t.id ? 'rounded-full bg-brand-600 px-4 py-2 text-sm font-bold text-white' : 'rounded-full border border-border px-4 py-2 text-sm font-medium text-fg-muted hover:text-fg'}>
              {t.name}
            </button>
          ))}
        </div>
      ) : null}
      {selected ? (
        <TeamDetailView teamId={selected} />
      ) : teams.length ? (
        <EmptyState icon={<IconUsers size={26} />} title="یک تیم را انتخاب کنید" body="از فهرست بالا یا انتخابگر فضای کاری، تیم موردنظر را برگزینید." />
      ) : (
        <EmptyState
          icon={<IconUsers size={26} />}
          title="هنوز تیمی ندارید"
          body="با ساخت تیم، همکاران را دعوت کنید و از یک کیف پول و کیت برند مشترک استفاده کنید."
          action={<Button onClick={() => setCreating(true)}>ساخت اولین تیم</Button>}
        />
      )}
      <Modal open={creating} onClose={() => setCreating(false)} title="ساخت تیم جدید" description="تیم با پلن رایگان ساخته می‌شود؛ برای دعوت اعضا به پلن کسب‌وکار ارتقا دهید." size="sm">
        <CreateTeam
          onCreated={(id) => {
            setTeamId(id);
            setCreating(false);
          }}
        />
      </Modal>
    </div>
  );
}
