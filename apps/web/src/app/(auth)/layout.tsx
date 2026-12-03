import type { ReactNode } from 'react';

/** Route group (auth): /login, /verify … — centered card layout. Pages are added by the auth/web engineer. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-[var(--radius-card)] border border-border bg-surface p-8 shadow-[var(--shadow-card)]">{children}</div>
    </main>
  );
}
