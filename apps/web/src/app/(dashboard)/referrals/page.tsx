import type { Metadata } from 'next';
import { ReferralsPage } from './referrals-page';

export const metadata: Metadata = { title: 'دعوت از دوستان' };

export default function Page() {
  return <ReferralsPage />;
}
