'use client';

/*
 * Live preview: compiles the ProjectDoc with the composer (preview mode) and plays it in
 * `<hyperframes-player>` (iframe + HyperFrames runtime, all served from our origin — see
 * packages/composer/PREVIEW.md). Recompiles ~200 ms after each edit and restores the playhead.
 * Publishes time/playing to the playback store and registers play/pause/seek controls.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectDoc } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import {
  buildEditorPreview,
  docToPreviewTime,
  HF_RUNTIME_SCRIPT,
  isPlayerElement,
  loadPlayerScript,
  missingAssetIds,
  PREVIEW_RECOMPILE_MS,
  previewToDocTime,
  type HyperframesPlayerElement,
  type PlayerReadyDetail,
  type PlayerTimeDetail,
  type PreviewAssetMap,
  type PreviewBrandKit,
} from '@/lib/preview';
import type { PlaybackStore } from './playback-store';

export interface PreviewPlayerProps {
  doc: ProjectDoc;
  assets: PreviewAssetMap;
  watermark: boolean;
  /** The project's brand kit: logo overlay + brand colours/fonts, as the export applies them. */
  brandKit?: PreviewBrandKit | null;
  store: PlaybackStore;
  className?: string;
  /** Max time to wait for asset URLs before compiling with placeholders (ms). */
  assetWaitMs?: number;
}

export function PreviewPlayer({ doc, assets, watermark, brandKit = null, store, className, assetWaitMs = 2500 }: PreviewPlayerProps) {
  const host = useRef<HTMLDivElement>(null);
  const playerRef = useRef<HyperframesPlayerElement | null>(null);
  const [scriptReady, setScriptReady] = useState(false);
  const [scriptError, setScriptError] = useState(false);
  const [html, setHtml] = useState<string | null>(null);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const cutsRef = useRef(doc.cuts);
  cutsRef.current = doc.cuts;
  const resume = useRef<{ time: number; playing: boolean } | null>(null);

  const missing = useMemo(() => missingAssetIds(doc, assets, brandKit).length, [doc, assets, brandKit]);
  const [waitedOut, setWaitedOut] = useState(false);
  useEffect(() => {
    if (!missing) return;
    const t = setTimeout(() => setWaitedOut(true), assetWaitMs);
    return () => clearTimeout(t);
  }, [missing, assetWaitMs]);

  // Load the web component once.
  useEffect(() => {
    let alive = true;
    loadPlayerScript().then(
      () => alive && setScriptReady(true),
      () => alive && setScriptError(true),
    );
    return () => {
      alive = false;
    };
  }, []);

  // Debounced compile.
  useEffect(() => {
    if (missing && !waitedOut) return;
    const t = setTimeout(() => {
      try {
        const preview = buildEditorPreview(doc, { assets, watermark, brandKit });
        setCompileError(null);
        setHtml((prev) => (prev === preview.html ? prev : preview.html));
      } catch (err) {
        setCompileError(err instanceof Error ? err.message : String(err));
      }
    }, html ? PREVIEW_RECOMPILE_MS : 0);
    return () => clearTimeout(t);
    // `html` only decides the debounce of the first compile.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, assets, watermark, brandKit, missing, waitedOut]);

  // Create the player element once the script is ready.
  useEffect(() => {
    if (!scriptReady || !host.current || playerRef.current) return;
    const el = document.createElement('hyperframes-player');
    el.setAttribute('runtime-src', HF_RUNTIME_SCRIPT);
    el.setAttribute('assets-loading-ui', 'none');
    el.setAttribute('disable-fullscreen', '');
    el.setAttribute('data-testid', 'preview-player');
    el.style.width = '100%';
    el.style.height = '100%';
    el.style.display = 'block';
    host.current.appendChild(el);
    if (!isPlayerElement(el)) return;
    const player = el;
    playerRef.current = player;

    const onReady = (e: Event) => {
      const d = (e as CustomEvent<PlayerReadyDetail>).detail;
      setLoading(false);
      store.set({ ready: true, duration: d?.duration ?? player.duration, error: null });
      const r = resume.current;
      resume.current = null;
      if (r) {
        const t = Math.min(r.time, Math.max(0, (d?.duration ?? player.duration) - 0.01));
        player.seek(t);
        if (r.playing) player.play();
      } else {
        const t = docToPreviewTime(store.get().docTime, cutsRef.current);
        if (t > 0) player.seek(t);
      }
    };
    const onTime = (e: Event) => {
      const t = (e as CustomEvent<PlayerTimeDetail>).detail?.currentTime ?? player.currentTime;
      store.set({ previewTime: t, docTime: previewToDocTime(t, cutsRef.current) });
    };
    const onPlay = () => store.set({ playing: true });
    const onPause = () => store.set({ playing: false });
    const onEnded = () => store.set({ playing: false });
    const onError = () => {
      setLoading(false);
      store.set({ error: 'پیش‌نمایش بارگذاری نشد؛ صفحه را تازه کنید.', ready: false });
    };
    player.addEventListener('ready', onReady);
    player.addEventListener('timeupdate', onTime);
    player.addEventListener('play', onPlay);
    player.addEventListener('pause', onPause);
    player.addEventListener('ended', onEnded);
    player.addEventListener('error', onError);

    const seekPreview = (t: number, o?: { keepPlaying?: boolean }) => {
      const clamped = Math.max(0, Math.min(t, Math.max(0, store.get().duration - 0.01)));
      store.set({ previewTime: clamped, docTime: previewToDocTime(clamped, cutsRef.current) });
      if (!player.ready) {
        resume.current = { time: clamped, playing: false };
        return;
      }
      player.seek(clamped, o?.keepPlaying ? { keepPlaying: true } : undefined);
    };
    store.register({
      play: () => {
        if (!player.ready) return;
        if (player.currentTime >= player.duration - 0.05) player.seek(0);
        player.play();
      },
      pause: () => player.pause(),
      toggle: () => {
        if (!player.ready) return;
        if (player.paused) {
          if (player.currentTime >= player.duration - 0.05) player.seek(0);
          player.play();
        } else player.pause();
      },
      seekPreview,
      seekDoc: (t, o) => seekPreview(docToPreviewTime(t, cutsRef.current), o),
    });

    return () => {
      store.register(null);
      player.removeEventListener('ready', onReady);
      player.removeEventListener('timeupdate', onTime);
      player.removeEventListener('play', onPlay);
      player.removeEventListener('pause', onPause);
      player.removeEventListener('ended', onEnded);
      player.removeEventListener('error', onError);
      try {
        player.pause();
      } catch {
        // already torn down
      }
      player.remove();
      playerRef.current = null;
    };
  }, [scriptReady, store]);

  // Push a new composition, keeping the playhead.
  useEffect(() => {
    const player = playerRef.current;
    if (!player || !html) return;
    if (player.getAttribute('srcdoc') === html) return;
    if (player.ready) resume.current = { time: player.currentTime, playing: !player.paused };
    store.set({ ready: false });
    player.setAttribute('srcdoc', html);
  }, [html, scriptReady, store]);

  const failed = scriptError || compileError;
  return (
    <div className={cn('relative overflow-hidden bg-black', className)} data-testid="preview">
      <div ref={host} className="absolute inset-0" />
      {loading && !failed ? (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/60 text-white">
          <span aria-hidden="true" className="size-8 animate-spin rounded-full border-2 border-white border-e-transparent" />
          <span className="text-xs">در حال آماده‌سازی پیش‌نمایش…</span>
        </div>
      ) : null}
      {failed ? (
        <div role="alert" className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center text-sm leading-7 text-white">
          {scriptError ? 'پخش‌کنندهٔ پیش‌نمایش بارگذاری نشد؛ اتصال را بررسی و صفحه را تازه کنید.' : 'ساخت پیش‌نمایش با خطا روبه‌رو شد. آخرین تغییر را واگرد کنید.'}
        </div>
      ) : null}
    </div>
  );
}
