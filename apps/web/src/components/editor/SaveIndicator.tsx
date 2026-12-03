'use client';

/*
 * Autosave status in the toolbar, plus the conflict dialog shown when someone else (another tab,
 * a teammate or an AI job) saved a newer version since we loaded ours.
 */
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { useEditor } from './editor-context';
import { IconAlert, IconCheck } from './icons';
import { Button, Dialog, Spinner, useToast } from './ui';

export function SaveIndicator({ className }: { className?: string }) {
  const { save, retrySave, canEdit } = useEditor();
  if (!canEdit) return <span className={cn('text-xs text-fg-muted', className)}>فقط مشاهده</span>;
  const s = save.status;
  return (
    <span className={cn('flex items-center gap-1.5 text-xs', className)} data-testid="save-status" data-status={s} aria-live="polite">
      {s === 'saving' ? (
        <>
          <Spinner className="size-3.5" />
          <span className="text-fg-muted">در حال ذخیره…</span>
        </>
      ) : s === 'dirty' ? (
        <span className="text-fg-muted">تغییرات ذخیره نشده</span>
      ) : s === 'saved' ? (
        <>
          <IconCheck size={14} className="text-success" />
          <span className="text-fg-muted">ذخیره شد</span>
        </>
      ) : s === 'conflict' ? (
        <>
          <IconAlert size={14} className="text-warning" />
          <span className="text-warning">نسخهٔ جدیدتری هست</span>
        </>
      ) : (
        <>
          <IconAlert size={14} className="text-danger" />
          <span className="text-danger" title={save.messageFa ?? undefined}>
            {s === 'offline' ? 'آفلاین؛ بعداً ذخیره می‌شود' : 'ذخیره نشد'}
          </span>
          <button type="button" className="font-semibold text-primary underline-offset-4 hover:underline" onClick={retrySave}>
            تلاش دوباره
          </button>
        </>
      )}
    </span>
  );
}

export function ConflictDialog() {
  const { save, resolveConflict } = useEditor();
  const toast = useToast();
  const [busy, setBusy] = useState<'mine' | 'server' | null>(null);
  const open = save.status === 'conflict';
  const choose = async (c: 'mine' | 'server') => {
    setBusy(c);
    try {
      await resolveConflict(c);
    } catch {
      toast.show('انجام نشد؛ اتصال را بررسی کنید و دوباره تلاش کنید.', 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={() => undefined}
      dismissible={false}
      title="این پروژه جای دیگری هم تغییر کرده است"
      testId="conflict-dialog"
      footer={
        <>
          <Button variant="primary" loading={busy === 'mine'} disabled={!!busy} onClick={() => void choose('mine')}>
            نگه‌داشتن تغییرات من
          </Button>
          <Button variant="secondary" loading={busy === 'server'} disabled={!!busy} onClick={() => void choose('server')}>
            بارگذاری نسخهٔ جدیدتر
          </Button>
        </>
      }
    >
      <p className="text-sm leading-7 text-fg-muted">
        از زمانی که این صفحه را باز کرده‌اید، نسخهٔ جدیدتری ذخیره شده است (در زبانهٔ دیگر، توسط هم‌تیمی یا یک ابزار هوش مصنوعی). می‌توانید تغییرات خودتان را روی آن ذخیره کنید یا نسخهٔ جدیدتر را باز کنید. در هر دو حالت، نسخهٔ دیگر در «تاریخچهٔ نسخه‌ها» می‌ماند.
      </p>
    </Dialog>
  );
}
