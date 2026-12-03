import type { ReactNode } from 'react';
import { Logo } from '@/components/ui/misc';
import { IconCaptions, IconCheck, IconWallet } from '@/components/ui/icons';

/** Route group (auth): /login — form card + brand panel (desktop). */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <div className="flex flex-col px-4 py-6 sm:px-8">
        <Logo />
        <div className="flex flex-1 items-center justify-center py-8">
          <div className="w-full max-w-[25rem] rounded-[1.5rem] border border-border bg-surface p-6 shadow-[var(--shadow-card)] sm:p-8">{children}</div>
        </div>
        <p className="text-center text-xs text-fg-muted">میزبانی‌شده در ایران · بدون نیاز به فیلترشکن</p>
      </div>
      <aside className="relative hidden overflow-hidden bg-[#160a3d] text-white lg:flex lg:flex-col lg:justify-center lg:px-14">
        <div aria-hidden="true" className="absolute -start-32 -top-32 size-[30rem] rounded-full bg-brand-600/50 blur-3xl" />
        <div aria-hidden="true" className="absolute -bottom-40 -end-24 size-[26rem] rounded-full bg-accent-500/30 blur-3xl" />
        <div className="relative flex items-center gap-10">
          <div className="max-w-sm">
            <h2 className="text-3xl font-black leading-[1.4]">ویدیوی فارسی، بی‌دردسر و حرفه‌ای</h2>
            <ul className="mt-6 flex flex-col gap-3.5 text-[0.95rem] text-white/85">
              {[
                { icon: <IconCaptions size={18} />, text: 'زیرنویس فارسی خودکار با زمان‌بندی کلمه‌به‌کلمه' },
                { icon: <IconCheck size={18} />, text: 'قالب‌های نوروز، یلدا و حراج، آماده و قابل ویرایش' },
                { icon: <IconWallet size={18} />, text: 'تدوین رایگان؛ پرداخت ریالی فقط برای هوش مصنوعی' },
              ].map((f) => (
                <li key={f.text} className="flex items-center gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/10 text-accent-300">{f.icon}</span>
                  {f.text}
                </li>
              ))}
            </ul>
          </div>
          <div className="relative hidden w-52 shrink-0 overflow-hidden rounded-[1.75rem] border-[6px] border-white/10 shadow-2xl xl:block">
            <video src="/samples/hero.mp4" poster="/samples/hero.jpg" autoPlay muted loop playsInline className="block aspect-[9/16] w-full object-cover" aria-label="نمونهٔ ویدیوی ساخته‌شده با تدوین‌گر" />
          </div>
        </div>
      </aside>
    </main>
  );
}
