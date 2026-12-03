import type { Metadata } from 'next';
import { LegalPage } from '@/components/marketing/legal-page';

export const metadata: Metadata = {
  title: 'شرایط استفاده',
  description: 'شرایط و قوانین استفاده از تدوین‌گر',
  alternates: { canonical: '/terms' },
};

export default function Page() {
  return <LegalPage file="terms-fa.md" />;
}
