import type { Metadata } from 'next';
import { MarketReviewPage } from './market-review';

export const metadata: Metadata = { title: 'مدیریت — بررسی بازارچه' };

export default function Page() {
  return <MarketReviewPage />;
}
