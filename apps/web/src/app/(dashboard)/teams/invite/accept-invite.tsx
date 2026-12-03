'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { errorText } from '@/components/account/use-resource';
import { useApis, useWorkspace } from '@/components/account/workspace';
import { IconUsers } from '@/components/ui/icons';
import { Alert, Button, LinkButton } from '@/components/ui/primitives';
import { useAuth } from '@/lib/auth-context';

export function AcceptInvite() {
  const params = useSearchParams();
  const router = useRouter();
  const apis = useApis();
  const { reload } = useAuth();
  const { setTeamId } = useWorkspace();
  const token = params.get('token') ?? '';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : 'پیوند دعوت کامل نیست.');

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const { team } = await apis.teams.acceptInviteToken(token);
      await reload();
      setTeamId(team.id);
      router.replace('/team');
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-5 py-10 text-center">
      <span className="grid size-16 place-items-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-lg">
        <IconUsers size={30} />
      </span>
      <div>
        <h1 className="text-2xl font-black">دعوت به تیم</h1>
        <p className="mt-2 text-fg-muted">با پذیرفتن دعوت، به پروژه‌ها، کیت برند و کیف پول مشترک تیم دسترسی پیدا می‌کنید.</p>
      </div>
      {error ? <Alert tone="danger" className="w-full text-start">{error}</Alert> : null}
      <div className="flex gap-2">
        <Button onClick={accept} loading={busy} disabled={!token}>
          پذیرفتن دعوت
        </Button>
        <LinkButton href="/dashboard" variant="ghost">
          بعداً
        </LinkButton>
      </div>
    </div>
  );
}
