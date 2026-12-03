import type { Metadata } from 'next';
import { DevelopersPage } from './developers-page';

export const metadata: Metadata = { title: 'API و توسعه‌دهندگان' };

export default function Page() {
  return <DevelopersPage />;
}
