import type { Metadata } from 'next';
import { BrandPage } from './brand-page';

export const metadata: Metadata = { title: 'کیت برند' };

export default function Page() {
  return <BrandPage />;
}
