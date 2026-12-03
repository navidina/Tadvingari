'use client';

/*
 * Mini waveform of the main media with the removed (silence-cut) ranges shaded. Time runs
 * left→right like the timeline. Click/keyboard to seek. Peaks are decoded in the browser (Web
 * Audio); while decoding (or if the browser can't decode the file) a neutral bar is shown.
 */
import { useEffect, useRef, useState } from 'react';
import type { CutRange } from '@tadvingari/shared';
import { decodePeaks } from '@/lib/preview';
import { usePlaybackState, type PlaybackStore } from '@/components/preview/playback-store';

const BUCKETS = 240;
const peakCache = new Map<string, number[]>();

export function MiniWaveform({
  mediaUrl,
  cacheKey,
  clip,
  duration,
  cuts,
  store,
  height = 56,
}: {
  mediaUrl: string | null;
  /** Stable key for the media (asset id): signed URLs change, the audio does not. */
  cacheKey: string;
  /** Placement of the media on the document timeline. */
  clip: { start: number; duration: number; mediaStart: number; speed: number };
  /** Document length (seconds) — the waveform's full width. */
  duration: number;
  cuts: readonly CutRange[];
  store: PlaybackStore;
  height?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(() => peakCache.get(cacheKey) ?? null);
  const [failed, setFailed] = useState(false);
  const docTime = usePlaybackState(store, (s) => Math.round(s.docTime * 10) / 10);

  useEffect(() => {
    if (peaks || !mediaUrl) return;
    const ctrl = new AbortController();
    decodePeaks(mediaUrl, BUCKETS, ctrl.signal).then(
      (r) => {
        peakCache.set(cacheKey, r.peaks);
        setPeaks(r.peaks);
      },
      () => !ctrl.signal.aborted && setFailed(true),
    );
    return () => ctrl.abort();
  }, [mediaUrl, cacheKey, peaks]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const w = c.clientWidth || 300;
    c.width = Math.round(w * dpr);
    c.height = Math.round(height * dpr);
    const g = c.getContext('2d');
    if (!g) return;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, height);
    const styles = getComputedStyle(c);
    const fg = styles.getPropertyValue('--primary').trim() || '#6522f2';
    const muted = styles.getPropertyValue('--fg-muted').trim() || '#888';
    const danger = styles.getPropertyValue('--danger').trim() || '#dc2626';
    const total = Math.max(duration, 0.01);
    const x = (t: number) => (t / total) * w;
    const mid = height / 2;
    const bars = Math.max(24, Math.floor(w / 3));
    for (let i = 0; i < bars; i++) {
      const t = ((i + 0.5) / bars) * total;
      const inClip = t >= clip.start && t < clip.start + clip.duration;
      let amp = 0.12;
      if (inClip && peaks) {
        const media = clip.mediaStart + (t - clip.start) * clip.speed;
        const span = clip.mediaStart + clip.duration * clip.speed;
        const idx = Math.min(peaks.length - 1, Math.max(0, Math.floor((media / Math.max(span, 0.01)) * peaks.length)));
        amp = Math.max(0.06, peaks[idx] ?? 0);
      }
      const cut = cuts.some((r) => t >= r.start && t < r.end);
      g.fillStyle = cut ? danger : inClip ? fg : muted;
      g.globalAlpha = cut ? 0.35 : inClip ? 0.85 : 0.25;
      const bh = Math.max(2, amp * (height - 8));
      g.fillRect(x((i / bars) * total) + 0.5, mid - bh / 2, Math.max(1, w / bars - 1), bh);
    }
    g.globalAlpha = 1;
    for (const r of cuts) {
      g.fillStyle = danger;
      g.globalAlpha = 0.14;
      g.fillRect(x(r.start), 0, Math.max(1, x(r.end) - x(r.start)), height);
      g.globalAlpha = 0.9;
      g.fillRect(x(r.start), height - 3, Math.max(1, x(r.end) - x(r.start)), 3);
    }
    g.globalAlpha = 1;
    g.fillStyle = styles.getPropertyValue('--fg').trim() || '#000';
    g.fillRect(Math.min(w - 2, x(docTime)), 0, 2, height);
  }, [peaks, cuts, duration, clip, height, docTime]);

  return (
    <div className="flex flex-col gap-1" dir="ltr">
      <canvas
        ref={canvas}
        role="slider"
        tabIndex={0}
        aria-label="موج صدا و بخش‌های حذف‌شده؛ برای پخش کلیک کنید"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(docTime)}
        data-testid="mini-waveform"
        data-cuts={cuts.length}
        className="h-14 w-full cursor-pointer rounded-lg bg-surface-muted"
        style={{ height }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          store.controls.seekDoc(((e.clientX - r.left) / r.width) * duration, { keepPlaying: true });
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') store.controls.seekDoc(Math.min(duration, docTime + 1));
          if (e.key === 'ArrowLeft') store.controls.seekDoc(Math.max(0, docTime - 1));
        }}
      />
      {failed && !peaks ? <span className="text-[11px] text-fg-muted" dir="rtl">نمایش موج صدا در این مرورگر ممکن نشد؛ بخش‌های حذف‌شده با رنگ قرمز مشخص‌اند.</span> : null}
    </div>
  );
}
