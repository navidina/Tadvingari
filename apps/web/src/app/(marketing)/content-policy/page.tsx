import type { Metadata } from 'next';
import { LegalPage } from '@/components/marketing/legal-page';

export const metadata: Metadata = {
  title: 'سیاست محتوا',
  description: 'محتوای مجاز و ممنوع در تدوین‌گر و روند رسیدگی به گزارش‌ها',
  alternates: { canonical: '/content-policy' },
};

export default function Page() {
  return <LegalPage file="content-policy-fa.md" />;
}
