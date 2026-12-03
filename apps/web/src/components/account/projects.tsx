'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { ProjectDto } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import { ASPECT_LABELS_FA, aspectRatioCss, faClock, faRelative } from '../ui/format';
import { IconDuplicate, IconFilm, IconMore, IconTrash, IconType } from '../ui/icons';
import { Modal, useFeedback } from '../ui/overlay';
import { Button, Field, Input } from '../ui/primitives';
import { errorText } from './use-resource';
import { useApis } from './workspace';

const PLACEHOLDER_GRADIENTS = [
  'from-brand-500 to-fuchsia-600',
  'from-accent-400 to-rose-500',
  'from-emerald-500 to-sky-600',
  'from-sky-500 to-brand-600',
  'from-rose-500 to-brand-700',
];

/** Stable gradient for a project without a thumbnail. */
export function placeholderGradient(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PLACEHOLDER_GRADIENTS[h % PLACEHOLDER_GRADIENTS.length] ?? PLACEHOLDER_GRADIENTS[0]!;
}

function ProjectMenu({ project, onChanged }: { project: ProjectDto; onChanged: () => void }) {
  const apis = useApis();
  const { toast, confirm } = useFeedback();
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(project.title);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok, 'success');
      onChanged();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={`گزینه‌های ${project.title}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="grid size-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-muted hover:text-fg"
      >
        <IconMore size={18} />
      </button>
      {open ? (
        <div className="absolute end-0 top-full z-20 mt-1 w-44 overflow-hidden rounded-xl border border-border bg-surface p-1 text-sm shadow-xl">
          <button type="button" className="flex w-full items-center gap-2 rounded-lg px-3 py-2 hover:bg-surface-muted" onClick={() => { setOpen(false); setRenaming(true); }}>
            <IconType size={16} /> تغییر نام
          </button>
          <button type="button" disabled={busy} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 hover:bg-surface-muted" onClick={() => { setOpen(false); void act(() => apis.workspace.duplicateProject(project.id), 'نسخهٔ تکراری ساخته شد.'); }}>
            <IconDuplicate size={16} /> تکثیر
          </button>
          <button
            type="button"
            disabled={busy}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-danger hover:bg-surface-muted"
            onClick={async () => {
              setOpen(false);
              if (await confirm({ title: `حذف «${project.title}»؟`, body: 'پروژه و نسخه‌های آن حذف می‌شود و قابل بازگشت نیست.', confirmLabel: 'حذف', danger: true })) {
                await act(() => apis.workspace.deleteProject(project.id), 'پروژه حذف شد.');
              }
            }}
          >
            <IconTrash size={16} /> حذف
          </button>
        </div>
      ) : null}
      <Modal open={renaming} onClose={() => setRenaming(false)} title="تغییر نام پروژه" size="sm">
        <form
          className="flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!title.trim()) return;
            setRenaming(false);
            await act(() => apis.workspace.renameProject(project.id, title.trim()), 'نام پروژه تغییر کرد.');
          }}
        >
          <Field label="نام" htmlFor={`rename-${project.id}`}>
            <Input id={`rename-${project.id}`} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} autoFocus />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setRenaming(false)}>
              انصراف
            </Button>
            <Button type="submit">ذخیره</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ProjectCard({ project, onChanged }: { project: ProjectDto; onChanged: () => void }) {
  return (
    <li className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-surface transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-card)]" data-testid="project-card">
      <Link href={`/editor/${project.id}`} className="relative block aspect-[4/3] overflow-hidden bg-surface-muted" aria-label={`باز کردن ${project.title}`}>
        <div className={cn('absolute inset-0 bg-gradient-to-br opacity-90', placeholderGradient(project.id))} />
        <div className="absolute inset-0 grid place-items-center p-4">
          <div className="relative max-h-full overflow-hidden rounded-lg bg-black/20 shadow-lg ring-1 ring-white/20" style={{ aspectRatio: aspectRatioCss(project.aspect), height: project.aspect === '16:9' ? 'auto' : '100%', width: project.aspect === '16:9' ? '100%' : 'auto' }}>
            {project.thumbnailUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={project.thumbnailUrl} alt="" loading="lazy" className="size-full object-cover" />
            ) : (
              <span className="grid size-full place-items-center text-white/80">
                <IconFilm size={28} />
              </span>
            )}
          </div>
        </div>
        <span className="absolute start-2 top-2 rounded-md bg-black/55 px-1.5 py-0.5 text-[0.7rem] font-bold text-white backdrop-blur">{ASPECT_LABELS_FA[project.aspect]}</span>
        {project.durationSec > 0 ? <span className="absolute bottom-2 end-2 rounded-md bg-black/55 px-1.5 py-0.5 text-[0.7rem] font-bold text-white backdrop-blur">{faClock(project.durationSec)}</span> : null}
      </Link>
      <div className="flex items-start gap-2 p-3">
        <div className="min-w-0 flex-1">
          <Link href={`/editor/${project.id}`} className="block truncate text-sm font-bold hover:text-brand-600">
            {project.title}
          </Link>
          <p className="text-xs text-fg-muted">ویرایش {faRelative(project.updatedAt)}</p>
        </div>
        <ProjectMenu project={project} onChanged={onChanged} />
      </div>
    </li>
  );
}
