'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { isApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useEditor } from './editor-context';
import { IconArrowBack, IconDownload, IconHistory, IconRedo, IconTimeline, IconUndo } from './icons';
import { SaveIndicator } from './SaveIndicator';
import { Button, useToast } from './ui';

export interface EditorToolbarProps {
  onExport(): void;
  onHistory(): void;
  timelineOpen: boolean;
  onToggleTimeline(): void;
  exportBadge?: 'rendering' | 'ready' | null;
  /** The docked timeline exists on desktop only (on mobile it is a tab). */
  showTimelineToggle?: boolean;
}

export function EditorToolbar({ onExport, onHistory, timelineOpen, onToggleTimeline, exportBadge, showTimelineToggle = false }: EditorToolbarProps) {
  const { undo, redo, canUndo, canRedo, undoLabel, redoLabel, canEdit } = useEditor();
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface px-2 sm:px-3" data-testid="editor-toolbar">
      <Link href="/dashboard" aria-label="بازگشت به پروژه‌ها" className="grid size-9 shrink-0 place-items-center rounded-[var(--radius-control)] text-fg-muted hover:bg-surface-muted hover:text-fg">
        <IconArrowBack size={20} />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col justify-center sm:flex-row sm:items-center sm:justify-start sm:gap-3">
        <ProjectTitle />
        <SaveIndicator className="hidden sm:flex" />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button size="icon" variant="ghost" onClick={undo} disabled={!canUndo || !canEdit} aria-label={undoLabel ? `واگرد: ${undoLabel}` : 'واگرد'} title={undoLabel ? `واگرد: ${undoLabel}` : 'واگرد (Ctrl+Z)'} data-testid="undo">
          <IconUndo size={19} />
        </Button>
        <Button size="icon" variant="ghost" onClick={redo} disabled={!canRedo || !canEdit} aria-label={redoLabel ? `ازنو: ${redoLabel}` : 'ازنو'} title={redoLabel ? `ازنو: ${redoLabel}` : 'ازنو (Ctrl+Shift+Z)'} data-testid="redo">
          <IconRedo size={19} />
        </Button>
        <span className="mx-1 hidden h-6 w-px bg-border sm:block" aria-hidden="true" />
        <Button size="icon" variant="ghost" onClick={onHistory} aria-label="تاریخچهٔ نسخه‌ها" title="تاریخچهٔ نسخه‌ها" data-testid="open-history">
          <IconHistory size={19} />
        </Button>
        {showTimelineToggle ? (
        <Button
          size="icon"
          variant="ghost"
          onClick={onToggleTimeline}
          aria-pressed={timelineOpen}
          aria-label="خط زمان"
          title="خط زمان چندلایه"
          className={cn(timelineOpen && 'bg-surface-muted text-primary')}
          data-testid="toggle-timeline"
        >
          <IconTimeline size={19} />
        </Button>
        ) : null}
        <Button variant="primary" onClick={onExport} className="ms-1 relative" data-testid="open-export">
          <IconDownload size={18} />
          <span className="hidden sm:inline">خروجی</span>
          {exportBadge ? (
            <span className={cn('absolute -end-1 -top-1 size-3 rounded-full border-2 border-surface', exportBadge === 'ready' ? 'bg-success' : 'animate-pulse bg-accent-500')} aria-label={exportBadge === 'ready' ? 'ویدیو آماده است' : 'در حال رندر'} />
          ) : null}
        </Button>
      </div>
    </header>
  );
}

function ProjectTitle() {
  const { project, renameProject, canEdit } = useEditor();
  const toast = useToast();
  const [value, setValue] = useState(project.title);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setValue(project.title);
  }, [project.title, editing]);

  const commit = async () => {
    setEditing(false);
    const t = value.trim();
    if (!t || t === project.title) {
      setValue(project.title);
      return;
    }
    try {
      await renameProject(t);
    } catch (err) {
      setValue(project.title);
      toast.show(isApiError(err) ? err.messageFa : 'تغییر نام انجام نشد.', 'error');
    }
  };

  return (
    <input
      aria-label="نام پروژه"
      value={value}
      readOnly={!canEdit}
      maxLength={120}
      onFocus={() => setEditing(true)}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setValue(project.title);
          e.currentTarget.blur();
        }
      }}
      className="h-8 w-full min-w-0 truncate rounded-md border border-transparent bg-transparent px-1.5 text-sm font-bold [field-sizing:content] hover:border-border focus:border-primary focus:outline-none sm:w-auto sm:min-w-24 sm:max-w-[320px]"
      data-testid="project-title"
    />
  );
}
