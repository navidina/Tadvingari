import Link from 'next/link';
import { Logo } from '../ui/misc';
import { IconInstagram, IconMail } from '../ui/icons';

const COLUMNS = [
  {
    title: 'محصول',
    links: [
      { href: '/#features', label: 'امکانات' },
      { href: '/#templates', label: 'قالب‌ها' },
      { href: '/#pricing', label: 'قیمت‌ها' },
      { href: '/login', label: 'ورود / ثبت‌نام' },
    ],
  },
  {
    title: 'کسب‌وکارها',
    links: [
      { href: '/#pricing', label: 'پلن کسب‌وکار' },
      { href: '/developers', label: 'API توسعه‌دهندگان' },
      { href: '/marketplace', label: 'بازارچهٔ قالب' },
      { href: '/referrals', label: 'همکاری در فروش' },
    ],
  },
  {
    title: 'قوانین',
    links: [
      { href: '/terms', label: 'شرایط استفاده' },
      { href: '/privacy', label: 'حریم خصوصی' },
      { href: '/content-policy', label: 'سیاست محتوا' },
      { href: '/licenses', label: 'مجوزهای متن‌باز' },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="flex flex-col gap-4">
          <Logo />
          <p className="max-w-xs text-sm leading-7 text-fg-muted">ویدیوساز فارسی برای تولیدکنندگان محتوا و کسب‌وکارهای ایرانی. میزبانی‌شده در ایران، بدون نیاز به فیلترشکن.</p>
          <div className="flex gap-2">
            <a href="mailto:hello@tadvingari.ir" aria-label="ایمیل" className="grid size-9 place-items-center rounded-lg border border-border text-fg-muted hover:text-fg">
              <IconMail size={18} />
            </a>
            <a href="https://instagram.com/tadvingari" target="_blank" rel="noopener noreferrer" aria-label="اینستاگرام" className="grid size-9 place-items-center rounded-lg border border-border text-fg-muted hover:text-fg">
              <IconInstagram size={18} />
            </a>
          </div>
        </div>
        {COLUMNS.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <h2 className="text-sm font-bold">{c.title}</h2>
            <ul className="mt-3 flex flex-col gap-2 text-sm text-fg-muted">
              {c.links.map((l) => (
                <li key={l.href + l.label}>
                  <Link href={l.href} className="hover:text-fg">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-border/70">
        <p className="mx-auto max-w-6xl px-4 py-5 text-xs text-fg-muted sm:px-6">© ۱۴۰۵ تدوین‌گر — همهٔ حقوق محفوظ است.</p>
      </div>
    </footer>
  );
}
