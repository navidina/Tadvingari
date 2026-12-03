import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { vazirmatn } from './fonts';
import { Providers } from '@/components/providers';
import { THEME_INIT_SCRIPT } from '@/lib/theme';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'تدوین‌گر — تدوین آنلاین ویدیو به فارسی', template: '%s | تدوین‌گر' },
  description: 'زیرنویس فارسی خودکار، موشن‌تکست و قالب‌های مناسبتی برای ریلز و آپارات؛ تدوین رایگان، پرداخت ریالی.',
  applicationName: 'تدوین‌گر',
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f6fb' },
    { media: '(prefers-color-scheme: dark)', color: '#0e0c18' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="fa" dir="rtl" className={vazirmatn.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-dvh">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
