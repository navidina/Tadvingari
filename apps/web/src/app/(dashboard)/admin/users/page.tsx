import type { Metadata } from 'next';
import { UsersPage } from './users-page';

export const metadata: Metadata = { title: 'مدیریت — کاربران' };

export default function Page() {
  return <UsersPage />;
}
