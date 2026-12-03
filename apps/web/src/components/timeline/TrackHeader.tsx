'use client';

import { memo, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Track } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import type { TrackFlag } from '@/lib/timeline';
import {
  IconAudio,
  IconClose,
  IconEye,
  IconEyeOff,
  IconImage,
  IconLock,
  IconMotion,
  IconText,
  IconUnlock,
  IconVideo,
  IconVolume,
  IconVolumeOff,
} from './icons';
import { CLIP_KIND_CLASSES } from './kind-styles';
import { HEADER_WIDTH, ROW_HEIGHT } from './layout';

const KIND_ICON = { video: IconVideo, image: IconImage, audio: IconAudio, text: IconText, motion: IconMotion } as const;

export interface TrackHeaderProps {
  track: Track;
  name: string;
  readOnly: boolean;
  onToggle: (trackId: string, flag: TrackFlag) => void;
  onRemove: (trackId: string) => void;
  /** Press on the grip: start dragging this track up/down in the stack. */
  onReorderStart?: (trackId: string, e: ReactPointerEvent<HTMLElement>) => void;
  /** Keyboard reorder from the grip: -1 = one row up (towards the front), +1 = one row down. */
  onReorderStep?: (trackId: string, step: -1 | 1) => void;
  /** This track is being dragged. */
  dragging?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
}

function GripIcon() {
  return (
    <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="3" r="1.3" />
      <circle cx="7" cy="3" r="1.3" />
      <circle cx="3" cy="8" r="1.3" />
      <circle cx="7" cy="8" r="1.3" />
      <circle cx="3" cy="13" r="1.3" />
      <circle cx="7" cy="13" r="1.3" />
    </svg>
  );
}

function FlagButton({ active, label, onClick, children, disabled }: { active: boolean; label: string; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'grid size-6 place-items-center rounded-md transition-colors disabled:opacity-40',
        active ? 'bg-danger/15 text-danger' : 'text-fg-muted hover:bg-surface-muted hover:text-fg',
      )}
    >
      {children}
    </button>
  );
}

function TrackHeaderImpl({ track, name, readOnly, onToggle, onRemove, onReorderStart, onReorderStep, dragging = false, canMoveUp = false, canMoveDown = false }: TrackHeaderProps) {
  const Icon = KIND_ICON[track.kind];
  const hasSound = track.kind === 'video' || track.kind === 'audio';
  const reorderable = Boolean(onReorderStart) && !readOnly && (canMoveUp || canMoveDown);
  const onGripKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!step) return;
    // Keep the timeline's global arrow-key shortcuts (nudge/seek) out of it.
    e.preventDefault();
    e.stopPropagation();
    if ((step === -1 && canMoveUp) || (step === 1 && canMoveDown)) onReorderStep?.(track.id, step);
  };
  return (
    <div
      dir="rtl"
      data-track-header={track.id}
      data-dragging={dragging || undefined}
      className={cn(
        'sticky left-0 z-10 flex shrink-0 items-center gap-1 border-b border-e border-border bg-surface ps-0.5 pe-2',
        dragging && 'z-20 bg-surface-muted shadow-[0_4px_14px_rgb(0_0_0/0.18)]',
      )}
      style={{ width: HEADER_WIDTH, height: ROW_HEIGHT }}
    >
      <button
        type="button"
        data-track-grip={track.id}
        aria-label={`جابه‌جایی ${name} (بکشید یا کلیدهای بالا و پایین)`}
        title="برای تغییر ترتیب لایه بکشید"
        disabled={!reorderable}
        onPointerDown={(e) => onReorderStart?.(track.id, e)}
        onKeyDown={onGripKey}
        className="grid h-full w-4 shrink-0 cursor-grab touch-none place-items-center rounded text-fg-muted/70 hover:text-fg active:cursor-grabbing disabled:cursor-default disabled:opacity-30"
      >
        <GripIcon />
      </button>
      <span className={cn('grid size-7 shrink-0 place-items-center rounded-md text-white', CLIP_KIND_CLASSES[track.kind].chip)}>
        <Icon width={15} height={15} />
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{name}</span>
      <div className="flex shrink-0 items-center">
        {hasSound ? (
          <FlagButton active={Boolean(track.muted)} label={track.muted ? `صدادار کردن ${name}` : `بی‌صدا کردن ${name}`} onClick={() => onToggle(track.id, 'muted')} disabled={readOnly}>
            {track.muted ? <IconVolumeOff width={15} height={15} /> : <IconVolume width={15} height={15} />}
          </FlagButton>
        ) : null}
        <FlagButton active={Boolean(track.hidden)} label={track.hidden ? `نمایش ${name}` : `پنهان کردن ${name}`} onClick={() => onToggle(track.id, 'hidden')} disabled={readOnly}>
          {track.hidden ? <IconEyeOff width={15} height={15} /> : <IconEye width={15} height={15} />}
        </FlagButton>
        <FlagButton active={Boolean(track.locked)} label={track.locked ? `باز کردن قفل ${name}` : `قفل کردن ${name}`} onClick={() => onToggle(track.id, 'locked')} disabled={readOnly}>
          {track.locked ? <IconLock width={15} height={15} /> : <IconUnlock width={15} height={15} />}
        </FlagButton>
        <FlagButton active={false} label={`حذف ${name}`} onClick={() => onRemove(track.id)} disabled={readOnly || Boolean(track.locked)}>
          <IconClose width={14} height={14} />
        </FlagButton>
      </div>
    </div>
  );
}

export const TrackHeader = memo(TrackHeaderImpl);
