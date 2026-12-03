import type { Metadata } from 'next';
import { LegalPage } from '@/components/marketing/legal-page';

export const metadata: Metadata = {
  title: 'حریم خصوصی',
  description: 'سیاست حفظ حریم خصوصی کاربران تدوین‌گر',
  alternates: { canonical: '/privacy' },
};

export default function Page() {
  return <LegalPage file="privacy-fa.md" />;
}
