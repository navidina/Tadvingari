import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { LegalFrame } from '@/components/marketing/legal-page';
import { LICENSE_TEXTS } from '@/content/legal/generated';

export const metadata: Metadata = {
  title: 'مجوزهای متن‌باز',
  description: 'نرم‌افزارها و فونت‌های متن‌بازی که تدوین‌گر از آن‌ها استفاده می‌کند و متن کامل مجوزهایشان',
  alternates: { canonical: '/licenses' },
};

/*
 * Open-source and font licences (docs/legal/licenses.md §11): the root NOTICE, the HyperFrames
 * Apache-2.0 licence and attribution, the Unicode data licence, the OFL 1.1 texts of the bundled
 * fonts and a note on GSAP. Texts come from src/content/legal/generated.ts (copied verbatim by
 * `pnpm --filter @tadvingari/web legal`). Upstream names appear here only for attribution.
 */

const FONT_NOTES: Record<string, string> = {
  'samim-font': 'نویسه‌های لاتین از فونت Open Sans با مجوز Apache-2.0',
  'shabnam-font': 'نویسه‌های لاتین از فونت Roboto با مجوز Apache-2.0',
};

const ltr = (s: string) => (
  <span dir="ltr" className="font-mono text-[0.85em]">
    {s}
  </span>
);

function LicenseText({ summary, text, testId }: { summary: ReactNode; text: string; testId?: string }) {
  return (
    <details className="group rounded-xl border border-border bg-surface-muted/50" data-testid={testId}>
      <summary className="cursor-pointer select-none rounded-xl px-4 py-3 text-sm font-bold hover:bg-surface-muted">{summary}</summary>
      <pre dir="ltr" className="max-h-[28rem] overflow-auto border-t border-border px-4 py-3 text-start text-[0.75rem] leading-6 whitespace-pre-wrap text-fg">
        {text}
      </pre>
    </details>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-24 flex-col gap-3">
      <h2 className="text-xl font-black">{title}</h2>
      {children}
    </section>
  );
}

export default function Page() {
  const { fonts } = LICENSE_TEXTS;
  return (
    <LegalFrame testId="licenses-page">
      <div className="flex flex-col gap-8 leading-8">
        <header className="flex flex-col gap-2">
          <h1 className="text-3xl font-black leading-[1.5]">مجوزهای متن‌باز</h1>
          <p className="text-fg-muted">
            تدوین‌گر روی نرم‌افزارها و فونت‌های متن‌باز ساخته شده است. این صفحه فهرست آن‌ها، اعلان‌های کپی‌رایت و متن کامل مجوزها را طبق
            شرط همین مجوزها در اختیار شما می‌گذارد. نام سازندگان فقط برای انتساب آمده و به معنای حمایت آن‌ها از تدوین‌گر نیست.
          </p>
        </header>

        <div className="relative overflow-x-auto rounded-xl border border-border max-sm:rounded-none max-sm:border-0">
          <table className="table-stack w-full text-sm">
            <thead className="bg-surface-muted">
              <tr>
                <th className="px-3 py-2 text-start font-bold">جزء</th>
                <th className="px-3 py-2 text-start font-bold">نسخه</th>
                <th className="px-3 py-2 text-start font-bold">مجوز</th>
                <th className="px-3 py-2 text-start font-bold">کاربرد</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-border/70 align-top">
                <td data-label="جزء" className="px-3 py-2">
                  <a href="#hyperframes" className="font-semibold underline underline-offset-4">
                    {ltr('HyperFrames')}
                  </a>
                </td>
                <td data-label="نسخه" className="px-3 py-2">{ltr('0.10.10')}</td>
                <td data-label="مجوز" className="px-3 py-2">{ltr('Apache-2.0')}</td>
                <td data-label="کاربرد" className="px-3 py-2">رندر ویدیو و پیش‌نمایش در ویرایشگر</td>
              </tr>
              {fonts.map((f) => (
                <tr key={f.pkg} className="border-t border-border/70 align-top">
                  <td data-label="جزء" className="px-3 py-2">
                    <a href={`#font-${f.pkg}`} className="font-semibold underline underline-offset-4">
                      فونت {f.nameFa}
                    </a>
                  </td>
                  <td data-label="نسخه" className="px-3 py-2">{ltr(f.version)}</td>
                  <td data-label="مجوز" className="px-3 py-2">{ltr('SIL OFL 1.1')}</td>
                  <td data-label="کاربرد" className="px-3 py-2">رابط کاربری و متن ویدیوها</td>
                </tr>
              ))}
              <tr className="border-t border-border/70 align-top">
                <td data-label="جزء" className="px-3 py-2">
                  <a href="#unicode" className="font-semibold underline underline-offset-4">
                    داده‌های یونیکد
                  </a>
                </td>
                <td data-label="نسخه" className="px-3 py-2">{ltr('15.1.0')}</td>
                <td data-label="مجوز" className="px-3 py-2">{ltr('Unicode License v3')}</td>
                <td data-label="کاربرد" className="px-3 py-2">همراه ابزار رندر</td>
              </tr>
              <tr className="border-t border-border/70 align-top">
                <td data-label="جزء" className="px-3 py-2">
                  <a href="#gsap" className="font-semibold underline underline-offset-4">
                    {ltr('GSAP')}
                  </a>
                </td>
                <td data-label="نسخه" className="px-3 py-2">{ltr('3.12.5')}</td>
                <td data-label="مجوز" className="px-3 py-2">{ltr("Standard 'no charge' license")}</td>
                <td data-label="کاربرد" className="px-3 py-2">پویانمایی قالب‌ها</td>
              </tr>
            </tbody>
          </table>
        </div>

        <Section id="hyperframes" title="HyperFrames — Apache License 2.0">
          <p>
            موتور رندر و پخش‌کنندهٔ پیش‌نمایش تدوین‌گر بر پایهٔ بسته‌های {ltr('hyperframes')}، {ltr('@hyperframes/core')} و {ltr('@hyperframes/player')} (نسخهٔ{' '}
            {ltr('0.10.10')}) است که با مجوز Apache 2.0 منتشر شده‌اند. این بسته‌ها بدون تغییر استفاده می‌شوند.
          </p>
          <LicenseText summary="اعلان انتساب (NOTICE)" text={LICENSE_TEXTS.hyperframesNotice} testId="license-hyperframes-notice" />
          <LicenseText summary="متن کامل Apache License 2.0" text={LICENSE_TEXTS.apache2} testId="license-apache2" />
        </Section>

        <Section id="fonts" title="فونت‌ها — SIL Open Font License 1.1">
          <p>
            فونت‌های فارسی رابط کاربری و ویدیوها با مجوز OFL 1.1 منتشر شده‌اند. این فونت‌ها فقط همراه سرویس استفاده می‌شوند و جداگانه فروخته
            نمی‌شوند. متنی که با آن‌ها در ویدیوی شما رندر می‌شود محدودیتی از این مجوز ندارد.
          </p>
          <ul className="flex flex-col gap-3">
            {fonts.map((f) => (
              <li key={f.pkg} id={`font-${f.pkg}`} className="scroll-mt-24">
                <LicenseText
                  summary={
                    <>
                      فونت {f.nameFa} ({ltr(`${f.pkg}@${f.version}`)}){FONT_NOTES[f.pkg] ? <span className="font-normal text-fg-muted"> — {FONT_NOTES[f.pkg]}</span> : null}
                    </>
                  }
                  text={f.license}
                  testId={`license-font-${f.pkg}`}
                />
              </li>
            ))}
          </ul>
        </Section>

        <Section id="unicode" title="داده‌های یونیکد — Unicode License v3">
          <p>ابزار رندر داده‌های نویسه‌های یونیکد (نسخهٔ ۱۵٫۱) را همراه دارد که با مجوز Unicode License v3 منتشر شده است.</p>
          <LicenseText summary="متن کامل Unicode License v3" text={LICENSE_TEXTS.unicode} testId="license-unicode" />
        </Section>

        <Section id="gsap" title="GSAP">
          <p>
            پویانمایی قالب‌ها از کتابخانهٔ {ltr('GSAP 3.12.5')} استفاده می‌کند. GSAP متن‌باز نیست؛ با «{ltr("Standard 'no charge' license")}» شرکت GreenSock
            (اکنون بخشی از Webflow) ارائه می‌شود و استفادهٔ ما تابع شرایط همان مجوز است. متن مجوز در{' '}
            <a href="https://gsap.com/standard-license" rel="noopener noreferrer" className="font-medium text-brand-600 underline underline-offset-4 dark:text-brand-300">
              {ltr('gsap.com/standard-license')}
            </a>{' '}
            آمده است.
          </p>
        </Section>

        <Section id="other" title="سایر بسته‌ها">
          <p>
            دیگر وابستگی‌های نرم‌افزاری سرویس عمدتاً با مجوزهای MIT، Apache-2.0، ISC و BSD منتشر شده‌اند. ابزارهای سمت سرور (مانند Chromium و FFmpeg)
            فقط روی زیرساخت خود ما اجرا می‌شوند. اعلان کامل انتساب در فایل NOTICE آمده است.
          </p>
          <LicenseText summary="فایل NOTICE تدوین‌گر" text={LICENSE_TEXTS.notice} testId="license-notice" />
        </Section>
      </div>
    </LegalFrame>
  );
}
