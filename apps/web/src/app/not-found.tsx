import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-3xl font-black">صفحه پیدا نشد</h1>
      <p className="text-fg-muted">نشانی را بررسی کنید یا به صفحهٔ اصلی برگردید.</p>
      <Link href="/" className="rounded-[var(--radius-control)] bg-primary px-5 py-2.5 font-bold text-primary-fg">
        صفحهٔ اصلی
      </Link>
    </main>
  );
}
