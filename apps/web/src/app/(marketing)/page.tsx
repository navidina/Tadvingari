import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ALL_TEMPLATES } from '@tadvingari/templates';
import { OCCASION_LABELS_FA } from '@tadvingari/shared';
import { PricingSection } from '@/components/marketing/pricing-section';
import { SiteFooter } from '@/components/marketing/site-footer';
import { SiteHeader } from '@/components/marketing/site-header';
import { WaitlistForm } from '@/components/marketing/waitlist-form';
import { faNum } from '@/components/ui/format';
import {
  IconBolt,
  IconCaptions,
  IconCheck,
  IconCrown,
  IconGlobe,
  IconPlay,
  IconScissors,
  IconSparkles,
  IconTemplate,
  IconType,
  IconUpload,
  IconWallet,
} from '@/components/ui/icons';
import { LinkButton } from '@/components/ui/primitives';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://tadvingari.ir';

const TITLE = 'تدوین‌گر — ویدیوساز فارسی با زیرنویس خودکار و قالب‌های نوروزی';
const DESCRIPTION =
  'ویدیو را آپلود کنید، زیرنویس فارسی خودکار بگیرید، قالب نوروز و یلدا و حراج را انتخاب کنید و ریلز ۹:۱۶ بسازید. متن فارسی بی‌نقص، پرداخت ریالی و بدون نیاز به فیلترشکن.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { absolute: TITLE },
  description: DESCRIPTION,
  keywords: ['تدوین ویدیو', 'زیرنویس فارسی', 'ویدیوساز آنلاین', 'قالب نوروز', 'ساخت ریلز', 'موشن گرافیک فارسی', 'تدوین‌گر'],
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    locale: 'fa_IR',
    siteName: 'تدوین‌گر',
    title: TITLE,
    description: DESCRIPTION,
    url: '/',
    images: [{ url: '/og.jpg', width: 1200, height: 630, alt: 'تدوین‌گر؛ ویدیوی فارسی بی‌دردسر' }],
  },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/og.jpg'] },
};

const FEATURES: { icon: ReactNode; title: string; body: string }[] = [
  { icon: <IconType size={22} />, title: 'متن فارسی بی‌نقص', body: 'حروف چسبیده، نیم‌فاصله و راست‌چین درست؛ با فونت‌های وزیرمتن، شبنم، ساحل و صمیم. دیگر خبری از حروف بریده‌بریده نیست.' },
  { icon: <IconCaptions size={22} />, title: 'زیرنویس فارسی خودکار', body: 'صدای ویدیو را به زیرنویس کلمه‌به‌کلمه تبدیل کنید، سریع ویرایش کنید و یکی از ده سبک کارائوکه، نئون یا کلاسیک را بزنید.' },
  { icon: <IconTemplate size={22} />, title: 'قالب‌های بومی', body: 'نوروز، یلدا، رمضان، بازگشایی مدارس و حراج‌های فصلی؛ قالب‌های فروشگاهی و آموزشی آماده که فقط متنشان را عوض می‌کنید.' },
  { icon: <IconWallet size={22} />, title: 'پرداخت ریالی', body: 'تدوین رایگان است. برای هوش مصنوعی توکن بخرید، با درگاه بانکی داخلی و فاکتور رسمی.' },
  { icon: <IconGlobe size={22} />, title: 'بدون فیلترشکن', body: 'سرورها در ایران است؛ سریع بارگذاری می‌شود و برای کار کردن به هیچ ابزار دیگری نیاز ندارید.' },
  { icon: <IconSparkles size={22} />, title: 'کارگردان هوشمند', body: 'ایده یا لینک محصول را بنویسید؛ تدوین‌گر سناریو، متن، موسیقی و قالب را می‌چیند و پیش‌نویس ویدیو را تحویل می‌دهد.' },
];

const STEPS = [
  { icon: <IconUpload size={22} />, title: 'آپلود یا انتخاب قالب', body: 'ویدیوی خودتان را بارگذاری کنید یا از یک قالب آماده شروع کنید.' },
  { icon: <IconScissors size={22} />, title: 'زیرنویس و ویرایش', body: 'زیرنویس خودکار، حذف سکوت، متن متحرک و موسیقی؛ همه در مرورگر.' },
  { icon: <IconBolt size={22} />, title: 'خروجی برای ریلز', body: 'خروجی عمودی ۹:۱۶، مربعی یا افقی؛ آمادهٔ اینستاگرام، تلگرام و آپارات.' },
];

const SHOWCASE_IDS = [
  'scene.nowruz-haftsin-greeting',
  'scene.yalda-greeting',
  'scene.shop-price-drop',
  'scene.black-friday-mega-sale',
  'scene.edu-quiz',
  'caption.karaoke',
  'scene.nowruz-sale',
  'scene.school-mehr-greeting',
];

const FAQ: { q: string; a: string }[] = [
  { q: 'تدوین‌گر رایگان است؟', a: 'بله. تدوین نامحدود، زیرنویس دستی، قالب‌های رایگان و خروجی ۷۲۰p (با واترمارک) همیشه رایگان است. هر حساب رایگان ماهانه ۱۰ توکن هدیه می‌گیرد تا هوش مصنوعی را امتحان کند.' },
  { q: 'توکن چیست و چطور مصرف می‌شود؟', a: 'توکن واحد پرداخت برای کارهای هوش مصنوعی است؛ مثل زیرنویس خودکار، حذف پس‌زمینه یا کارگردان هوشمند. قبل از هر کار، هزینهٔ دقیق نمایش داده می‌شود و اگر کار شکست بخورد توکن برمی‌گردد.' },
  { q: 'زیرنویس خودکار فارسی چقدر دقیق است؟', a: 'برای گفتار واضح فارسی دقت بسیار بالایی دارد و زمان‌بندی کلمه‌به‌کلمه است. هر کلمه را می‌توانید در ویرایشگر زیرنویس اصلاح کنید.' },
  { q: 'برای استفاده به فیلترشکن نیاز دارم؟', a: 'خیر. تدوین‌گر روی سرورهای داخل ایران میزبانی می‌شود و همهٔ امکانات بدون فیلترشکن کار می‌کند.' },
  { q: 'پرداخت چطور انجام می‌شود؟ فاکتور رسمی می‌دهید؟', a: 'پرداخت از طریق درگاه بانکی داخلی و به ریال است. برای هر پرداخت فاکتور قابل چاپ صادر می‌شود و کسب‌وکارها می‌توانند اطلاعات حقوقی (شناسه ملی و کد اقتصادی) ثبت کنند.' },
  { q: 'برای تیم و کسب‌وکار چه امکاناتی دارید؟', a: 'پلن کسب‌وکار شامل کیت برند (لوگو، رنگ و فونت)، کیف پول مشترک تیمی، نقش‌های دسترسی، خروجی بدون واترمارک و API برای ساخت انبوه ویدیو است.' },
  { q: 'مالکیت ویدیوهایی که می‌سازم با کیست؟', a: 'تمام حقوق ویدیوها و محتوای شما متعلق به خودتان است. فایل‌هایتان فقط برای پردازش درخواست شما استفاده می‌شود.' },
];

function SectionHeading({ eyebrow, title, body }: { eyebrow: string; title: string; body?: string }) {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-3 text-center">
      <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-bold text-brand-700 dark:bg-brand-900/40 dark:text-brand-200">{eyebrow}</span>
      <h2 className="text-[1.7rem] font-black leading-[1.45] sm:text-4xl sm:leading-[1.35]">{title}</h2>
      {body ? <p className="leading-8 text-fg-muted">{body}</p> : null}
    </div>
  );
}

function PhoneMockup() {
  return (
    <div className="relative mx-auto w-[15.5rem] sm:w-[17.5rem]">
      <div aria-hidden="true" className="absolute -inset-10 -z-10 rounded-full bg-gradient-to-tr from-brand-500/35 via-fuchsia-400/20 to-accent-400/35 blur-3xl" />
      <div className="overflow-hidden rounded-[2.4rem] border-[7px] border-[#17112b] bg-[#17112b] shadow-[0_30px_80px_-20px_rgba(46,16,101,0.55)]">
        <video
          src="/samples/hero.mp4"
          poster="/samples/hero.jpg"
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          className="block aspect-[9/16] w-full rounded-[1.9rem] object-cover"
          aria-label="نمونهٔ ویدیوی ساخته‌شده با قالب‌های نوروز، حراج و یلدا"
        />
      </div>
      <div className="absolute -start-14 top-16 hidden items-center gap-2 rounded-2xl border border-border bg-surface/95 px-3 py-2 text-sm font-bold shadow-lg backdrop-blur sm:flex">
        <span className="grid size-8 place-items-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
          <IconCaptions size={18} />
        </span>
        زیرنویس خودکار
      </div>
      <div className="absolute -end-12 bottom-24 hidden items-center gap-2 rounded-2xl border border-border bg-surface/95 px-3 py-2 text-sm font-bold shadow-lg backdrop-blur sm:flex">
        <span className="grid size-8 place-items-center rounded-xl bg-accent-100 text-accent-700 dark:bg-accent-900/50 dark:text-accent-300">
          <IconTemplate size={18} />
        </span>
        {faNum(ALL_TEMPLATES.length)} قالب آماده
      </div>
    </div>
  );
}

export default function HomePage() {
  const showcase = SHOWCASE_IDS.map((id) => ALL_TEMPLATES.find((t) => t.meta.id === id)?.meta).filter((m) => m !== undefined);
  return (
    <>
      <SiteHeader />
      <main>
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[38rem] bg-[radial-gradient(60rem_30rem_at_70%_-10%,color-mix(in_oklab,var(--color-brand-400)_22%,transparent),transparent)]" />
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-16 pt-8 sm:px-6 md:pt-14 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:pb-24">
            <div className="flex flex-col items-start gap-6">
              <span className="inline-flex items-center gap-2 rounded-full border border-accent-200 bg-accent-50 px-3 py-1 text-sm font-bold text-accent-800 dark:border-accent-800 dark:bg-accent-900/30 dark:text-accent-200">
                <span className="size-2 rounded-full bg-accent-500" /> بتای عمومی پیش از نوروز ۱۴۰۶
              </span>
              <h1 className="text-[2.15rem] font-black leading-[1.35] sm:text-5xl sm:leading-[1.3]">
                تدوین‌گر؛ <span className="bg-gradient-to-l from-brand-500 to-fuchsia-500 bg-clip-text text-transparent dark:from-brand-300 dark:to-fuchsia-300">ویدیوی فارسی</span> بی‌دردسر و حرفه‌ای
              </h1>
              <p className="max-w-xl text-lg leading-9 text-fg-muted">
                ویدیو را آپلود کنید، زیرنویس فارسی خودکار بگیرید، قالب نوروزی یا حراج را بزنید و ریلز ۹:۱۶ تحویل بگیرید. متن فارسی درست، پرداخت ریالی و بدون فیلترشکن.
              </p>
              <div className="flex w-full flex-col gap-3 min-[420px]:w-auto min-[420px]:flex-row">
                <LinkButton href="/login" size="lg" className="px-7">
                  <IconPlay size={18} /> شروع رایگان
                </LinkButton>
                <LinkButton href="#waitlist" size="lg" variant="outline" className="px-7">
                  عضویت در لیست انتظار
                </LinkButton>
              </div>
              <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-fg-muted">
                {['بدون نیاز به کارت بانکی', '۱۰ توکن هدیه هر ماه', 'تدوین نامحدود رایگان'].map((t) => (
                  <li key={t} className="flex items-center gap-1.5">
                    <IconCheck size={16} className="text-emerald-600 dark:text-emerald-400" /> {t}
                  </li>
                ))}
              </ul>
            </div>
            <PhoneMockup />
          </div>
        </section>

        {/* Features */}
        <section id="features" className="scroll-mt-20 border-y border-border/70 bg-surface/60 py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading eyebrow="چرا تدوین‌گر؟" title="ساخته‌شده برای ویدیوی فارسی" body="ابزارهای خارجی فارسی را خراب می‌کنند، فیلترند و پرداخت ریالی ندارند. تدوین‌گر از روز اول برای ما ساخته شده است." />
            <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map((f) => (
                <article key={f.title} className="group rounded-[1.25rem] border border-border bg-surface p-6 shadow-[var(--shadow-card)] transition hover:-translate-y-0.5 hover:border-brand-300 dark:hover:border-brand-700">
                  <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-lg shadow-brand-600/25">{f.icon}</span>
                  <h3 className="mt-5 text-lg font-black">{f.title}</h3>
                  <p className="mt-2 text-[0.95rem] leading-7 text-fg-muted">{f.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section className="py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading eyebrow="در سه قدم" title="از فایل خام تا ریلز آماده، در چند دقیقه" />
            <ol className="mt-12 grid gap-5 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="relative rounded-[1.25rem] border border-border bg-surface p-6">
                  <span className="absolute end-5 top-4 text-5xl font-black text-brand-100 dark:text-brand-900/60">{faNum(i + 1)}</span>
                  <span className="grid size-11 place-items-center rounded-xl bg-accent-100 text-accent-800 dark:bg-accent-900/40 dark:text-accent-200">{s.icon}</span>
                  <h3 className="mt-4 font-black">{s.title}</h3>
                  <p className="mt-1.5 text-sm leading-7 text-fg-muted">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Templates showcase */}
        <section id="templates" className="scroll-mt-20 bg-[#140b33] py-20 text-white">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto flex max-w-2xl flex-col items-center gap-3 text-center">
              <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-accent-300">کتابخانهٔ قالب</span>
              <h2 className="text-[1.7rem] font-black leading-[1.45] sm:text-4xl">قالب‌های مناسبتی و فروشگاهی، آماده</h2>
              <p className="leading-8 text-white/70">فقط متن و رنگ را عوض کنید؛ انیمیشن، فونت و چیدمان آماده است.</p>
            </div>
            <ul className="mt-8 flex flex-wrap justify-center gap-2">
              {(['nowruz', 'yalda', 'black_friday', 'school_reopening', 'ramadan', 'eid_fitr'] as const).map((o) => (
                <li key={o} className="rounded-full border border-white/15 bg-white/5 px-3.5 py-1.5 text-sm text-white/85">
                  {OCCASION_LABELS_FA[o]}
                </li>
              ))}
            </ul>
            <ul className="mt-10 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {showcase.map((t) => (
                <li key={t.id} className="group relative overflow-hidden rounded-2xl bg-white/5 ring-1 ring-white/10">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/templates/${t.id}.jpg`} alt={`قالب ${t.nameFa}`} loading="lazy" width={360} height={640} className="block aspect-[9/16] w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                  <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/80 to-transparent p-3 pt-10">
                    <span className="text-sm font-bold">{t.nameFa}</span>
                    {t.premium ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-accent-400 px-2 py-0.5 text-[0.7rem] font-bold text-[#3b1d04]">
                        <IconCrown size={12} /> ویژه
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-10 flex justify-center">
              <LinkButton href="/login?next=%2Ftemplates" variant="accent" size="lg">
                دیدن همهٔ {faNum(ALL_TEMPLATES.length)} قالب
              </LinkButton>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-20 py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading eyebrow="قیمت‌ها" title="تدوین رایگان، هوش مصنوعی به اندازهٔ مصرف" body="قیمت‌ها به تومان است و ۱۰٪ مالیات بر ارزش افزوده هنگام پرداخت اضافه می‌شود." />
            <div className="mt-12">
              <PricingSection />
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-20 border-t border-border/70 bg-surface/60 py-20">
          <div className="mx-auto max-w-3xl px-4 sm:px-6">
            <SectionHeading eyebrow="سؤالات متداول" title="پاسخ پرسش‌های رایج" />
            <div className="mt-10 flex flex-col gap-3">
              {FAQ.map((f) => (
                <details key={f.q} className="group rounded-2xl border border-border bg-surface px-5 open:shadow-[var(--shadow-card)]">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-bold [&::-webkit-details-marker]:hidden">
                    {f.q}
                    <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-surface-muted text-lg leading-none transition group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="pb-5 leading-8 text-fg-muted">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Waitlist */}
        <section id="waitlist" className="scroll-mt-20 py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="relative grid grid-cols-1 gap-10 overflow-hidden rounded-[2rem] bg-gradient-to-br from-brand-700 via-brand-800 to-[#1d0b4a] p-6 text-white sm:p-10 lg:grid-cols-2 lg:p-14">
              <div aria-hidden="true" className="absolute -end-24 -top-24 size-80 rounded-full bg-accent-400/25 blur-3xl" />
              <div className="relative flex flex-col justify-center gap-4">
                <h2 className="text-[1.7rem] font-black leading-[1.45] sm:text-4xl">زودتر از بقیه شروع کنید</h2>
                <p className="leading-8 text-white/80">در لیست انتظار ثبت‌نام کنید تا جزو اولین نفراتی باشید که به نسخهٔ بتا دسترسی پیدا می‌کنند. با دعوت دوستان، در صف جلوتر بروید.</p>
                <ul className="flex flex-col gap-2 text-sm text-white/85">
                  {['دسترسی زودهنگام به کارگردان هوشمند', 'قالب‌های ویژهٔ نوروز ۱۴۰۶', 'پشتیبانی مستقیم تیم محصول'].map((t) => (
                    <li key={t} className="flex items-center gap-2">
                      <IconCheck size={16} className="text-accent-300" /> {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="relative rounded-[1.5rem] bg-surface p-5 text-fg shadow-2xl sm:p-7">
                <WaitlistForm />
              </div>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
