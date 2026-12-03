'use client';

import { memo, type PointerEvent as ReactPointerEvent } from 'react';
import { TRANSITION_LABELS_FA, toPersianDigits, type Clip } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import { CLIP_KIND_LABELS_FA, formatSeconds } from '@/lib/timeline';
import { IconAudio, IconImage, IconMotion, IconText, IconVideo, IconVolumeOff } from './icons';
import { CLIP_KIND_CLASSES } from './kind-styles';

export type ClipPointerMode = 'move' | 'trim-start' | 'trim-end';

export interface ClipViewProps {
  clip: Clip;
  trackId: string;
  pxPerSec: number;
  label: string;
  thumbnailUrl?: string | null | undefined;
  selected: boolean;
  locked: boolean;
  muted: boolean;
  onPointerDown: (e: ReactPointerEvent<HTMLElement>, clip: Clip, trackId: string, mode: ClipPointerMode) => void;
  onKeySelect: (clipId: string, additive: boolean) => void;
}

const KIND_ICON = { video: IconVideo, image: IconImage, audio: IconAudio, text: IconText, motion: IconMotion } as const;

function ClipViewImpl({ clip, trackId, pxPerSec, label, thumbnailUrl, selected, locked, muted, onPointerDown, onKeySelect }: ClipViewProps) {
  const left = clip.start * pxPerSec;
  const width = Math.max(3, clip.duration * pxPerSec);
  const styles = CLIP_KIND_CLASSES[clip.kind];
  const Icon = KIND_ICON[clip.kind];
  const speed = clip.kind === 'video' || clip.kind === 'audio' ? clip.speed : 1;
  const showText = width >= 36;
  const tIn = clip.transitionIn && clip.transitionIn.type !== 'none' ? clip.transitionIn : null;
  const tOut = clip.transitionOut && clip.transitionOut.type !== 'none' ? clip.transitionOut : null;
  const fadeIn = clip.kind === 'audio' ? clip.fadeIn * pxPerSec : 0;
  const fadeOut = clip.kind === 'audio' ? clip.fadeOut * pxPerSec : 0;
  const silent = (clip.kind === 'video' || clip.kind === 'audio') && clip.volume === 0;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${CLIP_KIND_LABELS_FA[clip.kind]}: ${label}، شروع ${formatSeconds(clip.start)}، مدت ${formatSeconds(clip.duration)}`}
      data-clip-id={clip.id}
      data-track-id={trackId}
      data-kind={clip.kind}
      data-start={clip.start}
      data-duration={clip.duration}
      data-selected={selected ? 'true' : 'false'}
      className={cn(
        'group absolute top-1.5 bottom-1.5 select-none overflow-hidden rounded-lg border text-white shadow-sm outline-none',
        styles.fill,
        styles.edge,
        locked ? 'cursor-not-allowed opacity-70' : 'cursor-grab active:cursor-grabbing',
        muted && 'saturate-50',
        selected ? 'z-[2] ring-[2.5px] ring-fg ring-offset-1 ring-offset-bg brightness-110' : 'z-[1] hover:brightness-110',
        'focus-visible:ring-2 focus-visible:ring-accent-300',
      )}
      style={{ left, width, touchAction: 'none' }}
      onPointerDown={(e) => onPointerDown(e, clip, trackId, 'move')}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onKeySelect(clip.id, e.shiftKey || e.ctrlKey || e.metaKey);
        }
      }}
    >
      {thumbnailUrl && (clip.kind === 'video' || clip.kind === 'image') ? (
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-35"
          style={{ backgroundImage: `url(${thumbnailUrl})`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x' }}
        />
      ) : null}
      {clip.kind === 'audio' ? (
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 top-1/2 opacity-30"
          style={{
            backgroundImage:
              'repeating-linear-gradient(90deg, rgb(255 255 255 / .9) 0 2px, transparent 2px 5px), linear-gradient(transparent 30%, rgb(255 255 255 / .2))',
            maskImage: 'linear-gradient(transparent, black 25%, black 75%, transparent)',
          }}
        />
      ) : null}
      {fadeIn > 0 || fadeOut > 0 ? (
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" preserveAspectRatio="none">
          {fadeIn > 0 ? <line x1={0} y1="100%" x2={fadeIn} y2={0} className="stroke-white/80" strokeWidth={1.5} /> : null}
          {fadeOut > 0 ? <line x1={width - fadeOut} y1={0} x2={width} y2="100%" className="stroke-white/80" strokeWidth={1.5} /> : null}
        </svg>
      ) : null}
      {tIn ? (
        <span
          aria-hidden="true"
          title={`ترنزیشن ورود: ${TRANSITION_LABELS_FA[tIn.type]}`}
          className="pointer-events-none absolute left-0 top-0 h-full bg-gradient-to-r from-white/45 to-transparent"
          style={{ width: Math.max(6, tIn.duration * pxPerSec) }}
        />
      ) : null}
      {tOut ? (
        <span
          aria-hidden="true"
          title={`ترنزیشن خروج: ${TRANSITION_LABELS_FA[tOut.type]}`}
          className="pointer-events-none absolute right-0 top-0 h-full bg-gradient-to-l from-white/45 to-transparent"
          style={{ width: Math.max(6, tOut.duration * pxPerSec) }}
        />
      ) : null}

      {showText ? (
        <div dir="rtl" className="pointer-events-none relative flex h-full min-w-0 flex-col justify-center gap-0.5 px-2.5 text-right">
          <div className="flex min-w-0 items-center gap-1.5">
            <Icon width={13} height={13} className="shrink-0 opacity-90" />
            <span className="truncate text-xs font-semibold leading-5">{label}</span>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] leading-4 opacity-85">
            <span>{formatSeconds(clip.duration)}</span>
            {speed !== 1 ? <span className="rounded bg-black/30 px-1 font-semibold">{toPersianDigits(speed)}×</span> : null}
            {silent ? <IconVolumeOff width={11} height={11} /> : null}
          </div>
        </div>
      ) : null}

      {!locked ? (
        <>
          <span
            data-handle="start"
            aria-hidden="true"
            className="absolute inset-y-0 left-0 z-[3] w-2 cursor-ew-resize rounded-l-lg bg-white/0 transition-colors group-hover:bg-white/40"
            style={{ touchAction: 'none' }}
            onPointerDown={(e) => {
              e.stopPropagation();
              onPointerDown(e, clip, trackId, 'trim-start');
            }}
          />
          <span
            data-handle="end"
            aria-hidden="true"
            className="absolute inset-y-0 right-0 z-[3] w-2 cursor-ew-resize rounded-r-lg bg-white/0 transition-colors group-hover:bg-white/40"
            style={{ touchAction: 'none' }}
            onPointerDown={(e) => {
              e.stopPropagation();
              onPointerDown(e, clip, trackId, 'trim-end');
            }}
          />
        </>
      ) : null}
    </div>
  );
}

export const ClipView = memo(ClipViewImpl);
