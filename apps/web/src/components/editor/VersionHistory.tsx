'use client';

/*
 * Version history: autosaves, named snapshots, AI/aspect/export checkpoints. Restoring saves the
 * chosen version as a new current version (nothing is lost) and loads it into the editor.
 */
import { useCallback, useEffect, useState } from 'react';
import { formatJalali, formatRelativeFa, type ProjectVersionDto } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { FlushError } from './autosave';
import { useEditor } from './editor-context';
import { IconHistory } from './icons';
import { Button, Dialog, EmptyState, inputClass, Spinner, useToast } from './ui';

export function VersionHistoryDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const { api, project, doc, save, flush, adoptServerDoc, setProject, canEdit } = useEditor();
  const toast = useToast();
  const [items, setItems] = useState<ProjectVersionDto[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    async (more?: string) => {
      setError(null);
      try {
        const res = await api.listVersions(project.id, more);
        setItems((list) => (more && list ? [...list, ...res.items] : res.items));
        setCursor(res.nextCursor);
        setCurrentId(res.currentVersionId);
      } catch (err) {
        setError(isApiError(err) ? err.messageFa : 'تاریخچه دریافت نشد.');
      }
    },
    [api, project.id],
  );

  useEffect(() => {
    if (!open) return;
    setItems(null);
    void (async () => {
      // Make sure the latest edits are in the list.
      await flush().catch(() => undefined);
      await load();
    })();
  }, [open, flush, load]);

  const snapshot = async () => {
    const name = label.trim();
    if (!name) return;
    setBusy('snapshot');
    try {
      const base = await flush();
      const res = await api.saveNamedVersion(project.id, { doc, label: name, baseVersionId: base });
      setProject(res.project);
      adoptServerDoc(doc, res.version.id, `ذخیرهٔ نسخهٔ «${name}»`);
      setLabel('');
      toast.show(`نسخهٔ «${name}» ذخیره شد.`, 'success');
      await load();
    } catch (err) {
      toast.show(err instanceof FlushError || isApiError(err) ? err.messageFa : 'ذخیره انجام نشد.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const restore = async (v: ProjectVersionDto) => {
    setBusy(v.id);
    try {
      const base = await flush().catch((err: unknown) => {
        // Unsaved local edits are kept as their own version by the restore itself; only a
        // conflict needs the user's decision first.
        if (err instanceof FlushError && err.reason === 'conflict') throw err;
        return save.baseVersionId;
      });
      const res = await api.restoreVersion(project.id, v.id, base);
      setProject(res.project);
      adoptServerDoc(res.doc, res.version.id, 'بازگردانی نسخه');
      toast.show('نسخهٔ انتخابی بازگردانی شد. نسخهٔ قبلی هم در تاریخچه می‌ماند.', 'success');
      onClose();
    } catch (err) {
      toast.show(err instanceof FlushError || isApiError(err) ? err.messageFa : 'بازگردانی انجام نشد.', 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="تاریخچهٔ نسخه‌ها" testId="version-history" className="sm:max-w-md">
      <div className="flex flex-col gap-4">
        {canEdit ? (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void snapshot();
            }}
          >
            <input className={inputClass} placeholder="نام نسخه، مثلاً «قبل از تغییر موسیقی»" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} aria-label="نام نسخه" />
            <Button type="submit" variant="primary" loading={busy === 'snapshot'} disabled={!label.trim() || !!busy}>
              ذخیره
            </Button>
          </form>
        ) : null}
        {error ? <p className="rounded-lg bg-danger/10 p-3 text-xs text-danger">{error}</p> : null}
        {items === null && !error ? (
          <div className="grid place-items-center py-10">
            <Spinner />
          </div>
        ) : items && items.length === 0 ? (
          <EmptyState icon={<IconHistory size={28} />} title="هنوز نسخه‌ای ذخیره نشده" />
        ) : items ? (
          <ol className="flex flex-col">
            {items.map((v) => {
              const current = v.id === currentId;
              const date = new Date(v.createdAt);
              return (
                <li key={v.id} className={cn('flex items-center gap-3 border-b border-border py-2.5 last:border-0')} data-testid="version-item">
                  <span className={cn('size-2.5 shrink-0 rounded-full', current ? 'bg-success' : v.autosave ? 'bg-border' : 'bg-primary')} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{v.label ?? (v.autosave ? 'ذخیرهٔ خودکار' : 'نسخهٔ ذخیره‌شده')}</p>
                    <p className="text-[11px] text-fg-muted" title={formatJalali(date, 'YYYY/MM/DD HH:mm')}>
                      {formatRelativeFa(date)} · {formatJalali(date, 'HH:mm')}
                    </p>
                  </div>
                  {current ? (
                    <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">نسخهٔ فعلی</span>
                  ) : canEdit ? (
                    <Button size="sm" variant="secondary" loading={busy === v.id} disabled={!!busy} onClick={() => void restore(v)}>
                      بازگردانی
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : null}
        {cursor ? (
          <Button variant="ghost" onClick={() => void load(cursor)}>
            نسخه‌های قدیمی‌تر
          </Button>
        ) : null}
      </div>
    </Dialog>
  );
}
