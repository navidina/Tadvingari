'use client';

import type { ReactNode } from 'react';
import { useAuth } from '@/lib/auth-context';
import { IconShield } from '../ui/icons';
import { EmptyState, LinkButton } from '../ui/primitives';

/** Renders children only for platform admins (the API re-checks every admin call). */
export function AdminGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== 'admin') {
    return <EmptyState icon={<IconShield size={26} />} title="دسترسی مدیریت ندارید" body="این بخش فقط برای مدیران تدوین‌گر است." action={<LinkButton href="/dashboard">بازگشت به پیشخوان</LinkButton>} />;
  }
  return <>{children}</>;
}
