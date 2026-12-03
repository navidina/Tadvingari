import type { Metadata } from 'next';
import { PricingPage } from './pricing-page';

export const metadata: Metadata = { title: 'مدیریت — قیمت‌گذاری' };

export default function Page() {
  return <PricingPage />;
}
