'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/cn';
import { ThemeToggle } from '@/components/theme-toggle';
import { IconClose, IconMenu } from '../ui/icons';
import { Logo } from '../ui/misc';
import { LinkButton } from '../ui/primitives';

const NAV = [
  { href: '/#features', label: 'امکانات' },
  { href: '/#templates', label: 'قالب‌ها' },
  { href: '/#pricing', label: 'قیمت‌ها' },
  { href: '/#faq', label: 'سؤالات' },
];

export function SiteHeader() {
  const { status } = useAuth();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header className={cn('sticky top-0 z-40 transition', scrolled || open ? 'border-b border-border/70 bg-bg/85 backdrop-blur-lg' : 'bg-transparent')}>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Logo />
        <nav aria-label="پیمایش اصلی" className="hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className="rounded-lg px-3 py-2 text-[0.95rem] font-medium text-fg-muted transition hover:bg-surface-muted hover:text-fg">
              {n.label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <div className="hidden sm:block">
            <ThemeToggle />
          </div>
          {status === 'authenticated' ? (
            <LinkButton href="/dashboard" size="sm" className="h-10 px-4">
              پیشخوان
            </LinkButton>
          ) : (
            <>
              <Link href="/login" className="hidden rounded-lg px-3 py-2 text-[0.95rem] font-bold text-fg-muted hover:text-fg sm:inline-block">
                ورود
              </Link>
              <LinkButton href="/login" size="sm" className="h-10 px-4">
                شروع رایگان
              </LinkButton>
            </>
          )}
          <button
            type="button"
            className="grid size-10 place-items-center rounded-lg text-fg-muted hover:bg-surface-muted md:hidden"
            aria-label={open ? 'بستن فهرست' : 'باز کردن فهرست'}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <IconClose /> : <IconMenu />}
          </button>
        </div>
      </div>
      {open ? (
        <nav aria-label="پیمایش موبایل" className="border-t border-border/70 px-4 pb-4 md:hidden">
          <ul className="flex flex-col py-2">
            {NAV.map((n) => (
              <li key={n.href}>
                <a href={n.href} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-3 font-medium text-fg-muted hover:bg-surface-muted hover:text-fg">
                  {n.label}
                </a>
              </li>
            ))}
            {status !== 'authenticated' ? (
              <li>
                <Link href="/login" className="block rounded-lg px-3 py-3 font-bold">
                  ورود به حساب
                </Link>
              </li>
            ) : null}
          </ul>
          <ThemeToggle />
        </nav>
      ) : null}
    </header>
  );
}
