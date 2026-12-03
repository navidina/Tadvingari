import Link from 'next/link';
import { formatTokens, PLANS, toPersianDigits } from '@tadvingari/shared';
import { ThemeToggle } from '@/components/theme-toggle';

const features = [
  { title: 'زیرنویس فارسی خودکار', body: 'زمان‌بندی کلمه‌به‌کلمه و ویرایشگر سریع متن.' },
  { title: 'موشن‌تکست و قالب‌های بومی', body: 'نوروز، یلدا، حراج‌ها و قالب‌های فروشگاهی آماده.' },
  { title: 'پرداخت ریالی', body: 'تدوین رایگان؛ هوش مصنوعی با توکن و درگاه داخلی.' },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-12 px-6 py-10">
      <header className="flex items-center justify-between">
        <span className="text-xl font-black text-brand-700 dark:text-brand-300">تدوین‌گر</span>
        <ThemeToggle />
      </header>
      <section className="flex flex-col items-start gap-6">
        <span className="rounded-full bg-accent-100 px-3 py-1 text-sm font-medium text-accent-800 dark:bg-accent-900/40 dark:text-accent-200">
          بتای عمومی پیش از نوروز
        </span>
        <h1 className="text-4xl font-black leading-tight md:text-5xl">
          تدوین‌گر؛ <span className="text-brand-600 dark:text-brand-400">ویدیوی فارسی</span> بی‌دردسر
        </h1>
        <p className="max-w-2xl text-lg leading-8 text-fg-muted">
          ویدیو را آپلود کنید، زیرنویس فارسی خودکار بگیرید، قالب موشن را انتخاب کنید و خروجی عمودی ۹:۱۶ برای ریلز
          بسازید. متن و فونت فارسی، درست و بی‌نقص.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/login"
            className="rounded-[var(--radius-control)] bg-primary px-6 py-3 font-bold text-primary-fg shadow-[var(--shadow-card)] transition hover:bg-brand-700"
          >
            شروع رایگان
          </Link>
          <a href="#features" className="rounded-[var(--radius-control)] border border-border px-6 py-3 font-medium hover:bg-surface-muted">
            امکانات
          </a>
        </div>
      </section>

      <section id="features" className="grid gap-4 md:grid-cols-3">
        {features.map((f) => (
          <article key={f.title} className="rounded-[var(--radius-card)] border border-border bg-surface p-6 shadow-[var(--shadow-card)]">
            <h2 className="mb-2 text-lg font-bold">{f.title}</h2>
            <p className="leading-7 text-fg-muted">{f.body}</p>
          </article>
        ))}
      </section>

      <p className="text-sm text-fg-muted">
        پلن رایگان: خروجی {toPersianDigits('720p')} و {formatTokens(PLANS.free.entitlements.monthlyTokens)} هدیه در ماه.
      </p>
    </main>
  );
}
