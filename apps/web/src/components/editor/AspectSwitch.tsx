'use client';

/*
 * One-click aspect switch (9:16 / 1:1 / 16:9). The server re-lays out every clip for the new frame
 * (`POST /v1/projects/:id/aspect`), saved as a new version, so it is undoable via history too.
 */
import { useState } from 'react';
import { ASPECTS, type Aspect } from '@tadvingari/shared';
import { isApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { FlushError } from './autosave';
import { useEditor } from './editor-context';
import { Spinner, useToast } from './ui';

const LABELS: Record<Aspect, { label: string; hint: string; w: number; h: number }> = {
  '9:16': { label: '۹:۱۶', hint: 'ریلز، استوری، شورتز', w: 9, h: 16 },
  '1:1': { label: '۱:۱', hint: 'پست مربعی', w: 14, h: 14 },
  '16:9': { label: '۱۶:۹', hint: 'آپارات، یوتیوب', w: 16, h: 9 },
};

export function AspectSwitch({ className }: { className?: string }) {
  const { doc, project, api, flush, adoptServerDoc, setProject, canEdit } = useEditor();
  const toast = useToast();
  const [busy, setBusy] = useState<Aspect | null>(null);

  const change = async (aspect: Aspect) => {
    if (aspect === doc.aspect || busy) return;
    setBusy(aspect);
    try {
      const base = await flush();
      const res = await api.changeAspect(project.id, aspect, base);
      setProject(res.project);
      adoptServerDoc(res.doc, res.version?.id ?? null, `تغییر قاب به ${LABELS[aspect].label}`);
      if (res.warnings.length) toast.show(res.warnings[0]!, 'info');
    } catch (err) {
      toast.show(err instanceof FlushError ? err.messageFa : isApiError(err) ? err.messageFa : 'تغییر قاب انجام نشد.', 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div role="radiogroup" aria-label="قاب ویدیو" className={cn('inline-flex items-center gap-0.5 rounded-[var(--radius-control)] bg-surface-muted p-1', className)} data-testid="aspect-switch">
      {ASPECTS.map((a) => {
        const active = doc.aspect === a;
        const l = LABELS[a];
        return (
          <button
            key={a}
            type="button"
            role="radio"
            aria-checked={active}
            title={`${l.label} — ${l.hint}`}
            disabled={!canEdit || !!busy}
            onClick={() => void change(a)}
            data-testid={`aspect-${a}`}
            className={cn('flex h-8 items-center gap-1.5 rounded-[calc(var(--radius-control)-4px)] px-2 text-xs font-medium transition-colors disabled:cursor-not-allowed', active ? 'bg-surface text-fg shadow-sm' : 'text-fg-muted hover:text-fg')}
          >
            {busy === a ? <Spinner className="size-3.5" /> : <span aria-hidden="true" className="rounded-[3px] border-[1.5px] border-current" style={{ width: l.w, height: l.h }} />}
            <span className="tabular-nums">{l.label}</span>
          </button>
        );
      })}
    </div>
  );
}
