'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { aspectSize, toPersianDigits, type Clip, type ProjectDoc, type TemplateMeta } from '@tadvingari/shared';
import { listTemplates } from '@tadvingari/templates';
import { ClipInspector, setTimelineDragData, Timeline, useTimelineHistory, type DragClipKind, type TimelineDragItem } from '@/components/timeline';
import { ThemeToggle } from '@/components/theme-toggle';
import { cn } from '@/lib/cn';
import { createClipFromDragItem, formatSeconds, insertClip, OP_LABELS_FA, type TimelineAsset } from '@/lib/timeline';
import { DEMO_ASSETS, demoDoc } from './demo-data';

const KIND_LABEL: Record<TimelineAsset['kind'], string> = { video: 'ویدیو', image: 'تصویر', audio: 'صدا' };

/** Developer playground for the timeline: media library, mock preview, inspector and timeline. */
export function TimelinePlayground({ stress = false }: { stress?: boolean }) {
  const templates = useMemo<TemplateMeta[]>(
    () => [...listTemplates({ kind: 'motion' }), ...listTemplates({ kind: 'scene' })].map((t) => t.meta).filter((m) => m.aspects.includes('9:16')),
    [],
  );
  const history = useTimelineHistory(() => demoDoc(templates[0], stress));
  const { doc } = history;
  const [selection, setSelection] = useState<string[]>([]);
  const [currentTime, setCurrentTime] = useState(3);
  const [playing, setPlaying] = useState(false);
  const [lastLabel, setLastLabel] = useState<string>('');

  // Playback clock (the real editor drives this from the preview player).
  const timeRef = useRef(currentTime);
  timeRef.current = currentTime;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const next = timeRef.current + (now - last) / 1000;
      last = now;
      if (next >= doc.duration) {
        setCurrentTime(doc.duration);
        setPlaying(false);
        return;
      }
      setCurrentTime(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, doc.duration]);

  const onChange = useCallback(
    (next: ProjectDoc, label: string, options?: { coalesceKey?: string }) => {
      history.apply(next, label, options);
      setLastLabel(label);
    },
    [history],
  );
  const togglePlay = useCallback(() => {
    setPlaying((p) => {
      if (!p && timeRef.current >= doc.duration - 0.05) setCurrentTime(0);
      return !p;
    });
  }, [doc.duration]);

  const addAtPlayhead = (item: TimelineDragItem) => {
    const clip = createClipFromDragItem(item, currentTime, { assets: DEMO_ASSETS, templates });
    if (!clip) return;
    const r = insertClip(doc, { clip }, { mediaDuration: (id) => DEMO_ASSETS.find((a) => a.id === id)?.duration ?? null });
    if (r.ok) {
      onChange(r.doc, OP_LABELS_FA.insert);
      setSelection([clip.id]);
    }
  };

  return (
    <div className="flex h-dvh flex-col bg-bg" data-testid="timeline-playground">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-surface px-4">
        <span className="text-base font-black text-brand-700 dark:text-brand-300">تدوین‌گر</span>
        <span className="text-sm font-semibold">زمین بازی تایم‌لاین</span>
        <span className="rounded-full bg-accent-100 px-2 py-0.5 text-[11px] font-medium text-accent-800 dark:bg-accent-900/40 dark:text-accent-200">فقط محیط توسعه</span>
        <span className="ms-auto text-xs text-fg-muted" data-testid="last-change">
          {lastLabel ? `آخرین تغییر: ${lastLabel}` : 'بدون تغییر'}
        </span>
        <button
          type="button"
          onClick={() => {
            history.reset(demoDoc(templates[0], stress));
            setSelection([]);
            setLastLabel('');
          }}
          className="rounded-[var(--radius-control)] border border-border px-3 py-1.5 text-sm hover:bg-surface-muted"
        >
          بازنشانی
        </button>
        <ThemeToggle />
      </header>

      <div className="flex min-h-0 flex-1">
        <MediaLibrary templates={templates} onAdd={addAtPlayhead} />
        <MockPreview doc={doc} time={currentTime} templates={templates} />
        <ClipInspector
          className="w-80 shrink-0 border-s border-border"
          doc={doc}
          selection={selection}
          onChange={onChange}
          assets={DEMO_ASSETS}
          templates={templates}
        />
      </div>

      <Timeline
        className="h-[400px] shrink-0 border-t border-border"
        doc={doc}
        onChange={onChange}
        currentTime={currentTime}
        onSeek={setCurrentTime}
        playing={playing}
        onTogglePlay={togglePlay}
        selection={selection}
        onSelect={setSelection}
        assets={DEMO_ASSETS}
        templates={templates}
        onUndo={history.undo}
        onRedo={history.redo}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
      />
    </div>
  );
}

function LibraryItem({ id, label, sub, kind, item, onAdd, thumb }: { id: string; label: string; sub: string; kind: DragClipKind; item: TimelineDragItem; onAdd: (i: TimelineDragItem) => void; thumb?: string | null }) {
  const chip: Record<DragClipKind, string> = { video: 'bg-brand-600', image: 'bg-sky-600', audio: 'bg-emerald-600', text: 'bg-accent-600', motion: 'bg-rose-600' };
  return (
    <li
      draggable
      data-testid={`library-item-${id}`}
      onDragStart={(e) => setTimelineDragData(e.dataTransfer, item, kind)}
      onDoubleClick={() => onAdd(item)}
      className="group flex cursor-grab items-center gap-2.5 rounded-xl border border-border bg-surface p-2 hover:border-primary/50 active:cursor-grabbing"
    >
      <span
        aria-hidden="true"
        className={cn('h-9 w-14 shrink-0 rounded-lg bg-cover bg-center', !thumb && chip[kind])}
        style={thumb ? { backgroundImage: `url("${thumb}")` } : undefined}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{label}</span>
        <span className="block truncate text-[11px] text-fg-muted">{sub}</span>
      </span>
      <button
        type="button"
        aria-label={`افزودن «${label}» در محل نشانگر`}
        title="افزودن در محل نشانگر"
        onClick={() => onAdd(item)}
        className="grid size-7 shrink-0 place-items-center rounded-lg text-lg leading-none text-fg-muted opacity-0 hover:bg-surface-muted hover:text-fg focus:opacity-100 group-hover:opacity-100"
      >
        +
      </button>
    </li>
  );
}

function MediaLibrary({ templates, onAdd }: { templates: TemplateMeta[]; onAdd: (i: TimelineDragItem) => void }) {
  return (
    <aside aria-label="کتابخانه" className="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-e border-border bg-surface p-3">
      <section>
        <h2 className="mb-2 text-xs font-bold text-fg-muted">رسانه‌ها</h2>
        <ul className="flex flex-col gap-1.5">
          {DEMO_ASSETS.map((a) => (
            <LibraryItem
              key={a.id}
              id={a.id}
              label={a.nameFa}
              sub={a.duration ? `${KIND_LABEL[a.kind]} • ${formatSeconds(a.duration)}` : KIND_LABEL[a.kind]}
              kind={a.kind}
              item={{ type: 'asset', assetId: a.id }}
              thumb={a.thumbnailUrl}
              onAdd={onAdd}
            />
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-2 text-xs font-bold text-fg-muted">متن</h2>
        <ul className="flex flex-col gap-1.5">
          <LibraryItem id="text" label="متن ساده" sub="عنوان یا توضیح" kind="text" item={{ type: 'text', text: 'متن تازه' }} onAdd={onAdd} />
        </ul>
      </section>
      <section>
        <h2 className="mb-2 text-xs font-bold text-fg-muted">قالب‌های موشن</h2>
        <ul className="flex flex-col gap-1.5">
          {templates.slice(0, 10).map((t) => (
            <LibraryItem
              key={t.id}
              id={t.id}
              label={t.nameFa}
              sub={`${t.kind === 'scene' ? 'صحنه' : 'موشن'} • ${formatSeconds(t.defaultDuration)}`}
              kind="motion"
              item={{ type: 'template', templateId: t.id }}
              onAdd={onAdd}
            />
          ))}
        </ul>
      </section>
    </aside>
  );
}

/** Lightweight stand-in for the HyperFrames preview: draws the active clips at `time`. */
function MockPreview({ doc, time, templates }: { doc: ProjectDoc; time: number; templates: TemplateMeta[] }) {
  const size = aspectSize(doc.aspect, '720p');
  const active: { clip: Clip; z: number }[] = [];
  doc.tracks.forEach((track, z) => {
    if (track.hidden) return;
    for (const clip of track.clips) if (clip.start <= time && clip.start + clip.duration > time) active.push({ clip, z });
  });
  const caption = doc.captions?.segments.find((s) => s.start <= time && s.end > time);
  const asset = (id: string) => DEMO_ASSETS.find((a) => a.id === id);
  return (
    <main className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 p-4">
      <div
        data-testid="mock-preview"
        className="relative overflow-hidden rounded-xl shadow-[var(--shadow-card)] ring-1 ring-border"
        style={{ aspectRatio: `${size.width} / ${size.height}`, height: 'min(100%, 440px)', background: doc.background, containerType: 'inline-size' }}
      >
        {active.map(({ clip, z }) => {
          if (clip.kind === 'audio') return null;
          if (clip.kind === 'video' || clip.kind === 'image') {
            const a = asset(clip.assetId);
            const t = clip.transform;
            const full = clip.kind === 'video' || clip.fit === 'cover';
            return (
              <div
                key={clip.id}
                className="absolute bg-cover bg-center"
                style={{
                  zIndex: z,
                  left: `${t.x}%`,
                  top: `${t.y}%`,
                  width: full ? '100%' : '60%',
                  height: full ? '100%' : '30%',
                  transform: `translate(-50%, -50%) scale(${t.scale}) rotate(${t.rotation}deg)`,
                  opacity: t.opacity,
                  backgroundImage: a?.thumbnailUrl ? `url("${a.thumbnailUrl}")` : undefined,
                }}
              />
            );
          }
          if (clip.kind === 'text') {
            const t = clip.transform;
            return (
              <div
                key={clip.id}
                dir="rtl"
                className="absolute whitespace-pre-wrap px-2 py-1"
                style={{
                  zIndex: z,
                  left: `${t.x}%`,
                  top: `${t.y}%`,
                  maxWidth: '90%',
                  transform: `translate(-50%, -50%) scale(${t.scale}) rotate(${t.rotation}deg)`,
                  opacity: t.opacity,
                  color: clip.style.color,
                  background: clip.style.background ?? undefined,
                  fontFamily: `${clip.style.fontFamily}, var(--font-vazirmatn), sans-serif`,
                  fontWeight: clip.style.fontWeight,
                  fontSize: `${(clip.style.fontSize / 1080) * 100}cqw`,
                  textAlign: clip.style.align,
                  lineHeight: clip.style.lineHeight,
                  borderRadius: 8,
                }}
              >
                {clip.text}
              </div>
            );
          }
          const meta = templates.find((m) => m.id === clip.templateId);
          return (
            <div key={clip.id} className="absolute inset-x-4 top-4 rounded-lg bg-rose-600/90 px-3 py-2 text-center text-sm font-bold text-white" style={{ zIndex: z }}>
              {meta?.nameFa ?? clip.templateId}
            </div>
          );
        })}
        {caption && doc.captions?.enabled ? (
          <div dir="rtl" className="absolute inset-x-3 bottom-6 z-50 text-center text-lg font-black text-white [text-shadow:0_2px_6px_rgb(0_0_0/.8)]">
            {caption.words.map((w) => w.text).join(' ')}
          </div>
        ) : null}
      </div>
      <p className="text-xs text-fg-muted">
        پیش‌نمایش ساده‌شده • {toPersianDigits(doc.aspect)} • {formatSeconds(time)}
      </p>
    </main>
  );
}
