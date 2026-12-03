'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TRACK_KINDS, type TrackKind } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import {
  formatTimecode,
  SHORTCUT_HELP_FA,
  TRACK_KIND_LABELS_FA,
  ZOOM_MAX,
  ZOOM_MIN,
  type CollisionMode,
} from '@/lib/timeline';
import {
  IconCopy,
  IconFit,
  IconKeyboard,
  IconLayers,
  IconMagnet,
  IconMinus,
  IconPause,
  IconPlay,
  IconPlus,
  IconRedo,
  IconRipple,
  IconScissors,
  IconTrash,
  IconUndo,
} from './icons';

export interface TimelineToolbarProps {
  playing: boolean;
  onTogglePlay?: (() => void) | undefined;
  currentTime: number;
  duration: number;
  readOnly: boolean;
  hasSelection: boolean;
  onSplit: () => void;
  onDelete: (ripple: boolean) => void;
  onDuplicate: () => void;
  onUndo?: (() => void) | undefined;
  onRedo?: (() => void) | undefined;
  canUndo: boolean;
  canRedo: boolean;
  onAddTrack: (kind: TrackKind) => void;
  snap: boolean;
  onSnapChange: (v: boolean) => void;
  collision: CollisionMode;
  onCollisionChange: (v: CollisionMode) => void;
  pxPerSec: number;
  onZoom: (pxPerSec: number) => void;
  onZoomFit: () => void;
}

function ToolButton({
  label,
  shortcut,
  onClick,
  disabled,
  active,
  children,
  testId,
}: {
  label: string;
  shortcut?: string;
  onClick?: (() => void) | undefined;
  disabled?: boolean;
  active?: boolean;
  children: ReactNode;
  testId?: string;
}) {
  const title = shortcut ? `${label} (${shortcut})` : label;
  return (
    <button
      type="button"
      title={title}
      aria-label={label}
      aria-keyshortcuts={shortcut}
      aria-pressed={active}
      data-testid={testId}
      disabled={disabled || !onClick}
      onClick={onClick}
      className={cn(
        'grid size-8 shrink-0 place-items-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-35',
        active ? 'bg-primary text-primary-fg' : 'text-fg hover:bg-surface-muted',
      )}
    >
      {children}
    </button>
  );
}

const Divider = () => <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-border" />;

export function TimelineToolbar(p: TimelineToolbarProps) {
  const [menu, setMenu] = useState<'tracks' | 'help' | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const zoomLog = Math.log(p.pxPerSec);
  return (
    <div role="toolbar" aria-label="ابزارهای تایم‌لاین" className="flex h-12 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border bg-surface px-2">
      <ToolButton label={p.playing ? 'توقف' : 'پخش'} shortcut="Space" onClick={p.onTogglePlay} testId="tl-play">
        {p.playing ? <IconPause /> : <IconPlay />}
      </ToolButton>
      <span data-testid="tl-timecode" className="mx-1.5 shrink-0 rounded-md bg-surface-muted px-2 py-1 text-xs font-semibold tabular-nums">
        <span className="text-fg">{formatTimecode(p.currentTime)}</span>
        <span className="mx-1 text-fg-muted">/</span>
        <span className="text-fg-muted">{formatTimecode(p.duration)}</span>
      </span>
      <Divider />
      <ToolButton label="برش در محل نشانگر" shortcut="S" onClick={p.onSplit} disabled={p.readOnly} testId="tl-split">
        <IconScissors />
      </ToolButton>
      <ToolButton label="حذف" shortcut="Delete" onClick={() => p.onDelete(false)} disabled={p.readOnly || !p.hasSelection} testId="tl-delete">
        <IconTrash />
      </ToolButton>
      <ToolButton label="حذف و بستن فاصله" shortcut="Shift+Delete" onClick={() => p.onDelete(true)} disabled={p.readOnly || !p.hasSelection} testId="tl-ripple-delete">
        <IconRipple />
      </ToolButton>
      <ToolButton label="تکثیر" shortcut="Ctrl+D" onClick={p.onDuplicate} disabled={p.readOnly || !p.hasSelection} testId="tl-duplicate">
        <IconCopy />
      </ToolButton>
      <Divider />
      <ToolButton label="واگرد" shortcut="Ctrl+Z" onClick={p.onUndo} disabled={!p.canUndo} testId="tl-undo">
        <IconUndo className="-scale-x-100" />
      </ToolButton>
      <ToolButton label="ازنو" shortcut="Ctrl+Y" onClick={p.onRedo} disabled={!p.canRedo} testId="tl-redo">
        <IconRedo className="-scale-x-100" />
      </ToolButton>
      <Divider />
      <div className="relative" ref={menu === 'tracks' ? menuRef : undefined}>
        <button
          type="button"
          data-testid="tl-add-track"
          aria-haspopup="menu"
          aria-expanded={menu === 'tracks'}
          disabled={p.readOnly}
          onClick={() => setMenu(menu === 'tracks' ? null : 'tracks')}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium hover:bg-surface-muted disabled:opacity-40"
        >
          <IconLayers width={16} height={16} />
          افزودن لایه
        </button>
        {menu === 'tracks' ? (
          <div role="menu" className="absolute right-0 top-9 z-50 w-40 rounded-xl border border-border bg-surface p-1 shadow-[var(--shadow-card)]">
            {TRACK_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                role="menuitem"
                onClick={() => {
                  p.onAddTrack(kind);
                  setMenu(null);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-right text-sm hover:bg-surface-muted"
              >
                <IconPlus width={14} height={14} />
                لایهٔ {TRACK_KIND_LABELS_FA[kind]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <ToolButton label={p.snap ? 'چسبندگی روشن است' : 'چسبندگی خاموش است'} onClick={() => p.onSnapChange(!p.snap)} active={p.snap} testId="tl-snap">
        <IconMagnet />
      </ToolButton>
      <label className="flex shrink-0 items-center gap-1.5 px-1 text-xs text-fg-muted">
        برخورد:
        <select
          value={p.collision}
          onChange={(e) => p.onCollisionChange(e.target.value as CollisionMode)}
          className="h-8 rounded-lg border border-border bg-surface px-1.5 text-xs text-fg"
          data-testid="tl-collision"
        >
          <option value="push">هل دادن کلیپ‌ها</option>
          <option value="reject">جلوگیری از هم‌پوشانی</option>
        </select>
      </label>

      <div className="ms-auto flex shrink-0 items-center gap-0.5">
        <div className="relative" ref={menu === 'help' ? menuRef : undefined}>
          <ToolButton label="میان‌برهای صفحه‌کلید" onClick={() => setMenu(menu === 'help' ? null : 'help')} active={menu === 'help'}>
            <IconKeyboard />
          </ToolButton>
          {menu === 'help' ? (
            <div role="dialog" aria-label="میان‌برهای صفحه‌کلید" className="absolute left-0 top-9 z-50 w-72 rounded-xl border border-border bg-surface p-3 text-sm shadow-[var(--shadow-card)]">
              <ul className="space-y-1.5">
                {SHORTCUT_HELP_FA.map((s) => (
                  <li key={s.keys} className="flex items-center justify-between gap-3">
                    <span>{s.labelFa}</span>
                    <kbd dir="ltr" className="rounded-md border border-border bg-surface-muted px-1.5 py-0.5 font-sans text-xs">
                      {s.keys}
                    </kbd>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <Divider />
        <ToolButton label="کوچک‌نمایی" shortcut="-" onClick={() => p.onZoom(p.pxPerSec / 1.4)} disabled={p.pxPerSec <= ZOOM_MIN} testId="tl-zoom-out">
          <IconMinus />
        </ToolButton>
        <input
          type="range"
          aria-label="بزرگ‌نمایی تایم‌لاین"
          data-testid="tl-zoom"
          min={Math.log(ZOOM_MIN)}
          max={Math.log(ZOOM_MAX)}
          step={0.01}
          value={zoomLog}
          onChange={(e) => p.onZoom(Math.exp(Number(e.target.value)))}
          className="w-28 accent-[var(--primary)]"
          dir="ltr"
        />
        <ToolButton label="بزرگ‌نمایی" shortcut="+" onClick={() => p.onZoom(p.pxPerSec * 1.4)} disabled={p.pxPerSec >= ZOOM_MAX} testId="tl-zoom-in">
          <IconPlus />
        </ToolButton>
        <ToolButton label="نمایش کل پروژه" shortcut="\\" onClick={p.onZoomFit} testId="tl-zoom-fit">
          <IconFit />
        </ToolButton>
      </div>
    </div>
  );
}
