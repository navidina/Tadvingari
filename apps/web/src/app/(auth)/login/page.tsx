import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginFlow } from '@/components/account/login-flow';
import { Spinner } from '@/components/ui/primitives';

export const metadata: Metadata = {
  title: 'ورود یا ثبت‌نام',
  description: 'ورود به تدوین‌گر با شمارهٔ موبایل و کد یک‌بارمصرف.',
  robots: { index: false },
};

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="grid min-h-60 place-items-center"><Spinner /></div>}>
      <LoginFlow />
    </Suspense>
  );
}
