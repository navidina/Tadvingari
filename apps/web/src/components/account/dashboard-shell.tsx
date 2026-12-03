'use client';

/*
 * App shell of the signed-in area: auth guard, workspace (personal/team) switcher, wallet chip,
 * desktop sidebar, mobile drawer + bottom navigation. Pages render inside <main>.
 */
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PLANS } from '@tadvingari/shared';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import type { WalletView } from '@/lib/api/billing';
import { ThemeToggle } from '@/components/theme-toggle';
import { faNum } from '../ui/format';
import {
  IconBuilding,
  IconCard,
  IconChart,
  IconChevronDown,
  IconCoin,
  IconFilm,
  IconGift,
  IconHome,
  IconKey,
  IconLogout,
  IconMenu,
  IconPalette,
  IconPlus,
  IconReceipt,
  IconSettings,
  IconShield,
  IconStore,
  IconTemplate,
  IconUsers,
  IconWallet,
  IconClose,
  IconCheck,
  IconFlag,
  IconClock,
} from '../ui/icons';
import { Logo } from '../ui/misc';
import { FeedbackProvider } from '../ui/overlay';
import { Button, Spinner } from '../ui/primitives';
import { useResource } from './use-resource';
import { useApis, useWorkspace, WorkspaceProvider } from './workspace';

interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  /** Extra path prefixes that mark the item active. */
  match?: string[];
  exact?: boolean;
}

const MAIN_NAV: { title: string; items: NavItem[] }[] = [
  {
    title: 'ساخت',
    items: [
      { href: '/dashboard', label: 'پیشخوان', icon: <IconHome size={19} />, exact: true },
      { href: '/templates', label: 'قالب‌ها', icon: <IconTemplate size={19} /> },
      { href: '/jobs', label: 'کارها و خروجی‌ها', icon: <IconFilm size={19} /> },
      { href: '/marketplace', label: 'بازارچهٔ قالب', icon: <IconStore size={19} /> },
    ],
  },
  {
    title: 'حساب و پرداخت',
    items: [
      { href: '/wallet', label: 'کیف پول توکن', icon: <IconWallet size={19} /> },
      { href: '/billing', label: 'اشتراک و پرداخت‌ها', icon: <IconCard size={19} />, exact: true, match: ['/billing/result'] },
      { href: '/billing/invoices', label: 'فاکتورها', icon: <IconReceipt size={19} /> },
      { href: '/referrals', label: 'دعوت از دوستان', icon: <IconGift size={19} /> },
    ],
  },
  {
    title: 'کسب‌وکار',
    items: [
      { href: '/team', label: 'تیم', icon: <IconUsers size={19} /> },
      { href: '/brand', label: 'کیت برند', icon: <IconPalette size={19} /> },
      { href: '/developers', label: 'API و توسعه‌دهندگان', icon: <IconKey size={19} /> },
    ],
  },
];

const ADMIN_NAV: NavItem[] = [
  { href: '/admin', label: 'شاخص‌ها', icon: <IconChart size={19} />, exact: true },
  { href: '/admin/pricing', label: 'قیمت‌گذاری', icon: <IconCoin size={19} /> },
  { href: '/admin/users', label: 'کاربران', icon: <IconUsers size={19} /> },
  { href: '/admin/reports', label: 'گزارش تخلف', icon: <IconFlag size={19} /> },
  { href: '/admin/marketplace', label: 'بررسی بازارچه', icon: <IconStore size={19} /> },
  { href: '/admin/jobs', label: 'پایش کارها', icon: <IconClock size={19} /> },
];

function isActive(pathname: string, item: NavItem): boolean {
  if (item.match?.some((m) => pathname.startsWith(m))) return true;
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

interface ShellContextValue {
  wallet: WalletView | undefined;
  reloadWallet(): Promise<void>;
}

const ShellContext = createContext<ShellContextValue>({ wallet: undefined, reloadWallet: async () => undefined });

/** Wallet of the current workspace as shown in the top bar; pages call reloadWallet after spending/buying. */
export function useShell(): ShellContextValue {
  return useContext(ShellContext);
}

function NavLinks({ pathname, onNavigate, isAdmin }: { pathname: string; onNavigate?: () => void; isAdmin: boolean }) {
  const linkClass = (active: boolean) =>
    cn(
      'flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.93rem] font-medium transition',
      active ? 'bg-brand-600 text-white shadow-md shadow-brand-600/25' : 'text-fg-muted hover:bg-surface-muted hover:text-fg',
    );
  return (
    <nav aria-label="پیمایش پیشخوان" className="flex flex-col gap-6">
      {MAIN_NAV.map((group) => (
        <div key={group.title}>
          <p className="mb-2 px-3 text-xs font-bold text-fg-muted/80">{group.title}</p>
          <ul className="flex flex-col gap-1">
            {group.items.map((item) => {
              const active = isActive(pathname, item);
              return (
                <li key={item.href}>
                  <Link href={item.href} onClick={onNavigate} aria-current={active ? 'page' : undefined} className={linkClass(active)}>
                    {item.icon}
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {isAdmin ? (
        <div>
          <p className="mb-2 flex items-center gap-1.5 px-3 text-xs font-bold text-danger">
            <IconShield size={14} /> مدیریت
          </p>
          <ul className="flex flex-col gap-1">
            {ADMIN_NAV.map((item) => {
              const active = isActive(pathname, item);
              return (
                <li key={item.href}>
                  <Link href={item.href} onClick={onNavigate} aria-current={active ? 'page' : undefined} className={linkClass(active)}>
                    {item.icon}
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </nav>
  );
}

function WorkspaceSwitcher() {
  const { user } = useAuth();
  const { team, teams, setTeamId } = useWorkspace();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const label = team ? team.name : 'فضای شخصی';
  const sub = team ? `${PLANS[team.plan].nameFa} · ${faNum(team.memberCount)} عضو` : PLANS[user?.plan ?? 'free'].nameFa;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        data-testid="workspace-switcher"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex w-full items-center gap-2.5 rounded-xl border border-border bg-surface px-2.5 py-2 text-start transition hover:border-brand-300"
      >
        <span className={cn('grid size-9 shrink-0 place-items-center rounded-lg text-sm font-black text-white', team ? 'bg-gradient-to-br from-accent-400 to-accent-600' : 'bg-gradient-to-br from-brand-500 to-brand-700')}>
          {team ? <IconBuilding size={18} /> : (user?.name?.trim()?.[0] ?? 'م')}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold">{label}</span>
          <span className="block truncate text-xs text-fg-muted">{sub}</span>
        </span>
        <IconChevronDown size={16} className="shrink-0 text-fg-muted" />
      </button>
      {open ? (
        <div role="listbox" aria-label="انتخاب فضای کاری" className="absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-xl border border-border bg-surface p-1 shadow-xl">
          {[{ id: null as string | null, name: 'فضای شخصی', hint: PLANS[user?.plan ?? 'free'].nameFa }, ...teams.map((t) => ({ id: t.id as string | null, name: t.name, hint: `${PLANS[t.plan].nameFa} · ${faNum(t.memberCount)} عضو` }))].map((w) => {
            const selected = (team?.id ?? null) === w.id;
            return (
              <button
                key={w.id ?? 'personal'}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  setTeamId(w.id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-sm hover:bg-surface-muted"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold">{w.name}</span>
                  <span className="block truncate text-xs text-fg-muted">{w.hint}</span>
                </span>
                {selected ? <IconCheck size={16} className="text-brand-600" /> : null}
              </button>
            );
          })}
          <Link href="/team?create=1" onClick={() => setOpen(false)} className="mt-1 flex items-center gap-2 rounded-lg border-t border-border px-3 py-2.5 text-sm font-bold text-brand-600 hover:bg-surface-muted dark:text-brand-300">
            <IconPlus size={16} /> ساخت تیم جدید
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function WalletChip({ wallet }: { wallet: WalletView | undefined }) {
  return (
    <Link
      href="/wallet"
      data-testid="wallet-chip"
      className="inline-flex h-10 items-center gap-2 rounded-full border border-accent-200 bg-accent-50 ps-1.5 pe-3.5 text-sm font-bold text-accent-900 transition hover:border-accent-300 dark:border-accent-800 dark:bg-accent-900/30 dark:text-accent-100"
      aria-label={wallet ? `موجودی: ${faNum(wallet.available)} توکن` : 'کیف پول'}
    >
      <span className="grid size-7 place-items-center rounded-full bg-gradient-to-br from-accent-300 to-accent-500 text-[#3b1d04]">
        <IconCoin size={16} />
      </span>
      {wallet ? faNum(wallet.available) : '…'}
      <span className="hidden text-xs font-medium opacity-70 sm:inline">توکن</span>
    </Link>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  const initial = user?.name?.trim()?.[0] ?? 'ک';
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="منوی حساب"
        data-testid="user-menu"
        className="grid size-10 place-items-center rounded-full bg-gradient-to-br from-brand-400 to-brand-700 font-black text-white shadow"
      >
        {initial}
      </button>
      {open ? (
        <div className="absolute end-0 top-full z-50 mt-2 w-60 overflow-hidden rounded-xl border border-border bg-surface p-1 shadow-xl">
          <div className="border-b border-border px-3 py-2.5">
            <p className="truncate text-sm font-bold">{user?.name || 'کاربر تدوین‌گر'}</p>
            <p className="ltr-nums text-xs text-fg-muted" dir="ltr">
              {user?.phone}
            </p>
          </div>
          <Link href="/settings" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-surface-muted">
            <IconSettings size={17} /> تنظیمات حساب
          </Link>
          <div className="px-3 py-2">
            <ThemeToggle />
          </div>
          <button
            type="button"
            onClick={async () => {
              setOpen(false);
              await logout();
              router.replace('/login');
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-danger hover:bg-surface-muted"
          >
            <IconLogout size={17} /> خروج
          </button>
        </div>
      ) : null}
    </div>
  );
}

const BOTTOM_NAV: NavItem[] = [
  { href: '/dashboard', label: 'خانه', icon: <IconHome size={22} />, exact: true },
  { href: '/templates', label: 'قالب‌ها', icon: <IconTemplate size={22} /> },
  { href: '/dashboard#new', label: 'ساخت', icon: <IconPlus size={24} /> },
  { href: '/jobs', label: 'کارها', icon: <IconFilm size={22} /> },
  { href: '/wallet', label: 'کیف پول', icon: <IconWallet size={22} /> },
];

function ShellFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/dashboard';
  const { user } = useAuth();
  const { teamId } = useWorkspace();
  const apis = useApis();
  const [drawer, setDrawer] = useState(false);
  const walletRes = useResource(() => apis.billing.wallet(teamId), [teamId, apis]);
  const isAdmin = user?.role === 'admin';

  useEffect(() => setDrawer(false), [pathname]);

  const ctx = useMemo<ShellContextValue>(() => ({ wallet: walletRes.data, reloadWallet: walletRes.reload }), [walletRes.data, walletRes.reload]);

  return (
    <ShellContext.Provider value={ctx}>
      <div className="min-h-dvh lg:grid lg:grid-cols-[17rem_minmax(0,1fr)] print:block">
        <aside className="sticky top-0 hidden h-dvh print:!hidden flex-col gap-5 overflow-y-auto border-e border-border bg-surface/70 px-4 py-5 backdrop-blur lg:flex">
          <Logo href="/dashboard" />
          <WorkspaceSwitcher />
          <NavLinks pathname={pathname} isAdmin={isAdmin} />
          <Link href="/settings" className="mt-auto flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.93rem] font-medium text-fg-muted hover:bg-surface-muted hover:text-fg">
            <IconSettings size={19} /> تنظیمات
          </Link>
        </aside>
        <div className="flex min-w-0 flex-col">
          <header className="sticky top-0 z-30 print:hidden border-b border-border/70 bg-bg/85 backdrop-blur-lg">
            <div className="flex h-16 items-center gap-3 px-4 sm:px-6">
              <button type="button" className="grid size-10 place-items-center rounded-lg text-fg-muted hover:bg-surface-muted lg:hidden" aria-label="باز کردن فهرست" onClick={() => setDrawer(true)}>
                <IconMenu />
              </button>
              <div className="lg:hidden">
                <Logo href="/dashboard" compact />
              </div>
              <div className="flex-1" />
              <WalletChip wallet={walletRes.data} />
              <UserMenu />
            </div>
          </header>
          <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 pt-6 sm:px-6 lg:pb-12">{children}</main>
        </div>
      </div>

      {drawer ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="فهرست">
          <button type="button" aria-label="بستن" className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 start-0 flex w-[19rem] max-w-[85vw] flex-col gap-5 overflow-y-auto bg-surface px-4 py-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <Logo href="/dashboard" />
              <button type="button" className="grid size-9 place-items-center rounded-lg hover:bg-surface-muted" aria-label="بستن فهرست" onClick={() => setDrawer(false)}>
                <IconClose />
              </button>
            </div>
            <WorkspaceSwitcher />
            <NavLinks pathname={pathname} isAdmin={isAdmin} onNavigate={() => setDrawer(false)} />
            <Link href="/settings" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.93rem] font-medium text-fg-muted hover:bg-surface-muted">
              <IconSettings size={19} /> تنظیمات
            </Link>
          </div>
        </div>
      ) : null}

      <nav aria-label="پیمایش سریع" className="print:hidden fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg lg:hidden">
        <ul className="mx-auto grid max-w-md grid-cols-5">
          {BOTTOM_NAV.map((item) => {
            const active = isActive(pathname, item);
            const isCreate = item.href === '/dashboard#new';
            return (
              <li key={item.href}>
                <Link href={item.href} aria-current={active && !isCreate ? 'page' : undefined} className={cn('flex flex-col items-center gap-0.5 py-2 text-[0.68rem] font-medium', active && !isCreate ? 'text-brand-600 dark:text-brand-300' : 'text-fg-muted')}>
                  {isCreate ? <span className="-mt-5 grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-lg shadow-brand-600/30">{item.icon}</span> : item.icon}
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </ShellContext.Provider>
  );
}

export function DashboardShell({ children }: { children: ReactNode }) {
  const { status, user, errorFa, reload } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status !== 'anonymous') return;
    const search = typeof window !== 'undefined' ? window.location.search : '';
    const next = `${pathname ?? '/dashboard'}${search}`;
    router.replace(`/login?next=${encodeURIComponent(next)}`);
  }, [status, pathname, router]);

  // A transient failure of /v1/users/me (offline, 5xx, 429) keeps the session: offer a retry.
  if (status === 'error' && !user) {
    return (
      <div className="grid min-h-dvh place-items-center p-6 text-center" role="alert" data-testid="dashboard-auth-error">
        <div className="flex max-w-sm flex-col items-center gap-3 text-fg-muted">
          <span className="text-sm leading-6">{errorFa}</span>
          <Button onClick={() => void reload()}>تلاش دوباره</Button>
        </div>
      </div>
    );
  }

  if (status !== 'authenticated' && !(status === 'error' && user)) {
    return (
      <div className="grid min-h-dvh place-items-center" aria-busy="true">
        <div className="flex flex-col items-center gap-3 text-fg-muted">
          <Spinner />
          <span className="text-sm">{status === 'anonymous' ? 'در حال انتقال به صفحهٔ ورود…' : 'در حال بارگذاری…'}</span>
        </div>
      </div>
    );
  }

  return (
    <WorkspaceProvider>
      <FeedbackProvider>
        <ShellFrame>{children}</ShellFrame>
      </FeedbackProvider>
    </WorkspaceProvider>
  );
}
