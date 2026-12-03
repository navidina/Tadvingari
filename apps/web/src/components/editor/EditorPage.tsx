'use client';

/*
 * Client entry points of the (editor) route group: auth gate, project loading states and the
 * "new video" upload flow.
 */
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Aspect } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { createEditorApi, type EditorApi } from './api';
import { EditorProvider, useProjectLoader } from './editor-context';
import { EditorShell } from './EditorShell';
import { IconAlert, IconArrowBack, IconCaptions, IconPalette, IconSparkles } from './icons';
import { Button, Segmented, Spinner, ToastProvider } from './ui';
import { UploadDropzone } from './UploadDropzone';
import { MVP_MAX_VIDEO_SECONDS } from './upload';

function FullScreen({ children }: { children: ReactNode }) {
  return <div className="grid h-dvh place-items-center bg-bg p-6 text-center text-fg">{children}</div>;
}

/** Waits for the session; anonymous visitors go to /login and come back here afterwards. */
export function AuthGate({ children }: { children: (api: EditorApi) => ReactNode }) {
  const { status, client, user, errorFa, reload } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const api = useMemo(() => createEditorApi(client), [client]);
  useEffect(() => {
    if (status === 'anonymous') router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [status, router, path]);
  // A transient failure of /v1/users/me keeps the session: stay in the editor if we know the user.
  if (status === 'error' && !user) {
    return (
      <FullScreen>
        <div className="flex max-w-sm flex-col items-center gap-3 text-sm text-fg-muted" role="alert" data-testid="editor-auth-error">
          <IconAlert size={28} className="text-danger" />
          <p className="leading-6">{errorFa}</p>
          <Button onClick={() => void reload()}>تلاش دوباره</Button>
        </div>
      </FullScreen>
    );
  }
  if (status !== 'authenticated' && !(status === 'error' && user)) {
    return (
      <FullScreen>
        <div className="flex flex-col items-center gap-3 text-sm text-fg-muted" data-testid="editor-auth-wait">
          <Spinner className="size-6" />
          {status === 'anonymous' ? 'برای ویرایش وارد حساب خود شوید…' : 'در حال آماده‌سازی…'}
        </div>
      </FullScreen>
    );
  }
  return <>{children(api)}</>;
}

export function ProjectEditorPage({ projectId }: { projectId: string }) {
  return (
    <ToastProvider>
      <AuthGate>{(api) => <ProjectLoader api={api} projectId={projectId} />}</AuthGate>
    </ToastProvider>
  );
}

function ProjectLoader({ api, projectId }: { api: EditorApi; projectId: string }) {
  const [state, retry] = useProjectLoader(api, projectId, true);
  if (state.status === 'loading') {
    return (
      <FullScreen>
        <div className="flex flex-col items-center gap-3 text-sm text-fg-muted" data-testid="editor-loading">
          <Spinner className="size-6" />
          در حال باز کردن پروژه…
        </div>
      </FullScreen>
    );
  }
  if (state.status === 'error') {
    const notFound = state.code === 'NOT_FOUND' || state.code === 'FORBIDDEN';
    return (
      <FullScreen>
        <div className="flex max-w-sm flex-col items-center gap-4" role="alert" data-testid="editor-load-error">
          <span className="grid size-14 place-items-center rounded-full bg-danger/10 text-danger">
            <IconAlert size={28} />
          </span>
          <p className="text-base font-bold">{notFound ? 'این پروژه پیدا نشد' : 'پروژه باز نشد'}</p>
          <p className="text-sm leading-7 text-fg-muted">{notFound ? 'ممکن است حذف شده باشد یا به آن دسترسی نداشته باشید.' : state.messageFa}</p>
          <div className="flex gap-2">
            {!notFound ? (
              <Button variant="primary" onClick={retry}>
                تلاش دوباره
              </Button>
            ) : null}
            <Link href="/dashboard" className="inline-flex h-10 items-center rounded-[var(--radius-control)] border border-border px-4 text-sm font-medium hover:bg-surface-muted">
              پروژه‌های من
            </Link>
          </div>
        </div>
      </FullScreen>
    );
  }
  return (
    <EditorProvider key={state.detail.project.id} detail={state.detail} api={api}>
      <EditorShell />
    </EditorProvider>
  );
}

// ---------------------------------------------------------------- /editor/new

const ASPECT_OPTIONS: { value: Aspect; label: string }[] = [
  { value: '9:16', label: 'ریلز ۹:۱۶' },
  { value: '1:1', label: 'مربع ۱:۱' },
  { value: '16:9', label: 'افقی ۱۶:۹' },
];

export function NewVideoPage() {
  return (
    <ToastProvider>
      <AuthGate>{(api) => <NewVideo api={api} />}</AuthGate>
    </ToastProvider>
  );
}

function NewVideo({ api }: { api: EditorApi }) {
  const router = useRouter();
  const [aspect, setAspect] = useState<Aspect>('9:16');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg" data-testid="editor-new">
      <header className="flex h-14 items-center gap-2 border-b border-border bg-surface px-3">
        <Link href="/dashboard" aria-label="بازگشت" className="grid size-9 place-items-center rounded-[var(--radius-control)] text-fg-muted hover:bg-surface-muted hover:text-fg">
          <IconArrowBack size={20} />
        </Link>
        <h1 className="text-sm font-bold">ویدیوی جدید</h1>
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8 sm:py-12">
        <div className="flex flex-col gap-2 text-center">
          <h2 className="text-2xl font-black leading-tight sm:text-3xl">ویدیوتان را بارگذاری کنید</h2>
          <p className="text-sm leading-7 text-fg-muted">زیرنویس فارسی خودکار، سبک‌های جذاب و خروجی آماده برای اینستاگرام و آپارات — در چند دقیقه.</p>
        </div>
        <div className="flex flex-col items-center gap-2">
          <span className="text-xs text-fg-muted">قاب ویدیو</span>
          <Segmented<Aspect> ariaLabel="قاب ویدیو" value={aspect} onChange={setAspect} options={ASPECT_OPTIONS} disabled={creating} />
        </div>
        <UploadDropzone
          api={api}
          kinds={['video']}
          maxSeconds={MVP_MAX_VIDEO_SECONDS}
          title="ویدیو را اینجا رها کنید یا انتخاب کنید"
          hint="حداکثر ۳ دقیقه، با فرمت‌های رایج مثل MP4 و MOV. فایل شما خصوصی می‌ماند."
          testId="new-video-upload"
          onUploaded={async (asset) => {
            setCreating(true);
            setError(null);
            try {
              const title = asset.filename.replace(/\.[^.]+$/, '').slice(0, 120) || 'ویدیوی جدید';
              const res = await api.createProject({ assetId: asset.id, aspect, title });
              router.replace(`/editor/${res.project.id}`);
            } catch (err) {
              setCreating(false);
              setError(isApiError(err) ? err.messageFa : 'ساخت پروژه انجام نشد؛ دوباره تلاش کنید.');
            }
          }}
        />
        {creating ? (
          <p className="flex items-center justify-center gap-2 text-sm text-fg-muted" data-testid="creating-project">
            <Spinner className="size-4" /> در حال ساخت پروژه…
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-lg bg-danger/10 p-3 text-center text-sm text-danger">
            {error}
          </p>
        ) : null}
        <ul className="grid gap-3 sm:grid-cols-3">
          {[
            { icon: <IconCaptions size={20} />, t: 'زیرنویس خودکار', d: 'کلمه‌به‌کلمه و هم‌زمان با گفتار' },
            { icon: <IconPalette size={20} />, t: '۱۰ سبک زیرنویس', d: 'کارائوکه، نئون، جعبه‌ای و…' },
            { icon: <IconSparkles size={20} />, t: 'حذف سکوت‌ها', d: 'ریتم تندتر با یک کلید' },
          ].map((f) => (
            <li key={f.t} className="flex items-start gap-3 rounded-xl border border-border bg-surface p-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-100 text-brand-700 dark:bg-brand-900/50 dark:text-brand-200">{f.icon}</span>
              <span>
                <span className="block text-sm font-bold">{f.t}</span>
                <span className="block text-xs text-fg-muted">{f.d}</span>
              </span>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
