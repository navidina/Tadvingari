'use client';

import { useCallback, useRef, useState } from 'react';
import { toPersianDigits } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import { IconPause, IconPlay } from '@/components/editor/icons';
import { usePlaybackState, type PlaybackStore } from './playback-store';

/** m:ss.d in Persian digits. */
export function formatClock(seconds: number, tenths = false): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const sec = tenths ? rest.toFixed(1).padStart(4, '0') : String(Math.floor(rest)).padStart(2, '0');
  return toPersianDigits(`${m}:${sec}`);
}

/**
 * Play/pause, scrubber and time for the preview. The scrubber runs left→right like the timeline
 * (time axis), and keeps playing while dragging if it was playing.
 */
export function PlayerControls({ store, className, compact = false }: { store: PlaybackStore; className?: string; compact?: boolean }) {
  const playing = usePlaybackState(store, (s) => s.playing);
  const ready = usePlaybackState(store, (s) => s.ready);
  const duration = usePlaybackState(store, (s) => s.duration);
  const time = usePlaybackState(store, (s) => s.previewTime);
  const [scrub, setScrub] = useState<number | null>(null);
  const wasPlaying = useRef(false);
  const dragging = useRef(false);
  const shown = scrub ?? time;

  const onScrubStart = useCallback(() => {
    dragging.current = true;
    wasPlaying.current = store.get().playing;
    if (wasPlaying.current) store.controls.pause();
  }, [store]);
  const onScrubEnd = useCallback(() => {
    if (!dragging.current) return;
    dragging.current = false;
    if (scrub !== null) store.controls.seekPreview(scrub);
    if (wasPlaying.current) store.controls.play();
    setScrub(null);
  }, [scrub, store]);

  return (
    <div className={cn('flex items-center gap-3', className)} data-testid="player-controls">
      <button
        type="button"
        onClick={() => store.controls.toggle()}
        disabled={!ready && !playing}
        aria-label={playing ? 'توقف' : 'پخش'}
        data-testid="play-toggle"
        data-playing={playing ? 'true' : 'false'}
        className={cn(
          'grid shrink-0 place-items-center rounded-full bg-primary text-primary-fg shadow-sm transition hover:bg-brand-700 disabled:opacity-50',
          compact ? 'size-9' : 'size-11',
        )}
      >
        {playing ? <IconPause size={compact ? 16 : 18} /> : <IconPlay size={compact ? 16 : 18} />}
      </button>
      <div dir="ltr" className="flex min-w-0 flex-1 items-center gap-2">
        <span className="w-12 shrink-0 text-end text-xs tabular-nums text-fg-muted" data-testid="player-time">
          {formatClock(shown, true)}
        </span>
        <input
          type="range"
          aria-label="جابه‌جایی در زمان"
          min={0}
          max={Math.max(duration, 0.01)}
          step={0.01}
          value={Math.min(shown, Math.max(duration, 0.01))}
          disabled={!duration}
          onPointerDown={onScrubStart}
          onKeyDown={(e) => {
            if (e.key === ' ') {
              e.preventDefault();
              store.controls.toggle();
            }
          }}
          onChange={(e) => {
            const t = Number(e.target.value);
            if (dragging.current) setScrub(t);
            store.controls.seekPreview(t);
          }}
          onPointerUp={onScrubEnd}
          onPointerCancel={onScrubEnd}
          onBlur={onScrubEnd}
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[var(--primary)]"
        />
        <span className="w-12 shrink-0 text-xs tabular-nums text-fg-muted">{formatClock(duration, true)}</span>
      </div>
    </div>
  );
}
