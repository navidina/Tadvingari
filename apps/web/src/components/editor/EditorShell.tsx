'use client';

/*
 * Editor layout. Desktop: toolbar · side nav + panel · preview stage · optional multi-track
 * timeline at the bottom. Mobile (< lg): toolbar · preview · active panel · bottom tab bar (the
 * timeline is one of the tabs). The timeline component is owned by the timeline module and mounted
 * here through its documented props contract (see ./README.md).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Aspect } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import { CaptionsPanel } from '@/components/captions/CaptionsPanel';
import { CaptionStylePanel } from '@/components/captions/CaptionStylePanel';
import { PlayerControls } from '@/components/preview/PlayerControls';
import { PreviewPlayer } from '@/components/preview/PreviewPlayer';
import { usePlaybackState } from '@/components/preview/playback-store';
import { ClipInspector, Timeline } from '@/components/timeline';
import { isBehindModal } from '@/lib/timeline';
import { AspectSwitch } from './AspectSwitch';
import { toTimelineAsset } from './doc-actions';
import { EditorToolbar } from './EditorToolbar';
import { useEditor } from './editor-context';
import { ExportDialog } from './ExportDialog';
import { IconCaptions, IconLayers, IconMedia, IconMusic, IconPalette, IconSparkles, IconTemplate, IconText, IconTimeline } from './icons';
import { AiPanel } from './panels/AiPanel';
import { MediaPanel } from './panels/MediaPanel';
import { MusicPanel } from './panels/MusicPanel';
import { TemplatesPanel } from './panels/TemplatesPanel';
import { TextPanel } from './panels/TextPanel';
import { ConflictDialog, SaveIndicator } from './SaveIndicator';
import { useToast } from './ui';
import { VersionHistoryDialog } from './VersionHistory';

export type PanelId = 'captions' | 'style' | 'templates' | 'text' | 'media' | 'music' | 'ai' | 'clip' | 'timeline';

interface NavItem {
  id: PanelId;
  label: string;
  title: string;
  icon: ReactNode;
  mobileOnly?: boolean;
}

const NAV: readonly NavItem[] = [
  { id: 'captions', label: 'زیرنویس', title: 'زیرنویس خودکار', icon: <IconCaptions size={22} /> },
  { id: 'style', label: 'سبک', title: 'سبک زیرنویس', icon: <IconPalette size={22} /> },
  { id: 'templates', label: 'قالب‌ها', title: 'متن متحرک و قالب‌های مناسبتی', icon: <IconTemplate size={22} /> },
  { id: 'text', label: 'متن', title: 'متن', icon: <IconText size={22} /> },
  { id: 'media', label: 'رسانه', title: 'کتابخانهٔ رسانه', icon: <IconMedia size={22} /> },
  { id: 'music', label: 'موسیقی', title: 'موسیقی و جلوهٔ صوتی', icon: <IconMusic size={22} /> },
  { id: 'ai', label: 'هوش مصنوعی', title: 'ابزارهای هوش مصنوعی', icon: <IconSparkles size={22} /> },
  { id: 'clip', label: 'کلیپ', title: 'ویژگی‌های کلیپ انتخاب‌شده', icon: <IconLayers size={22} /> },
  { id: 'timeline', label: 'خط زمان', title: 'خط زمان', icon: <IconTimeline size={22} />, mobileOnly: true },
];

const PANEL_STORAGE_KEY = 'tadv.editor.panel';
const TIMELINE_STORAGE_KEY = 'tadv.editor.timeline';

function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writePref(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // private mode: preference is not kept
  }
}

export function EditorShell() {
  const { doc, jobs, selection } = useEditor();
  const toast = useToast();
  const [panel, setPanel] = useState<PanelId>('captions');
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    const saved = readPref(PANEL_STORAGE_KEY) as PanelId | null;
    if (saved && NAV.some((n) => n.id === saved) && saved !== 'timeline' && saved !== 'clip') setPanel(saved);
    setTimelineOpen(readPref(TIMELINE_STORAGE_KEY) === '1');
    const mq = window.matchMedia('(min-width: 1024px)');
    const on = () => setIsDesktop(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const choosePanel = (id: PanelId) => {
    setPanel(id);
    if (id !== 'timeline' && id !== 'clip') writePref(PANEL_STORAGE_KEY, id);
  };
  const toggleTimeline = () =>
    setTimelineOpen((v) => {
      writePref(TIMELINE_STORAGE_KEY, v ? '0' : '1');
      return !v;
    });

  // Selecting a text/motion clip (e.g. on the timeline) opens its editor.
  const selectedKind = useSelectedKind();
  const prevSelection = useRef<readonly string[]>(selection);
  useEffect(() => {
    if (prevSelection.current === selection) return;
    prevSelection.current = selection;
    if (selection.length !== 1) return;
    if (selectedKind === 'text') setPanel('text');
    else if (selectedKind === 'motion') setPanel('templates');
  }, [selection, selectedKind]);

  // Tell the user when a render finishes while the dialog is closed.
  const renderStatus = jobs.render?.status;
  const prevRender = useRef(renderStatus);
  useEffect(() => {
    const prev = prevRender.current;
    prevRender.current = renderStatus;
    if (exportOpen || !prev || prev === renderStatus) return;
    if (renderStatus === 'succeeded') toast.show('ویدیوی شما آماده است.', 'success', { label: 'دانلود', onClick: () => setExportOpen(true) });
    if (renderStatus === 'failed') toast.show('رندر انجام نشد.', 'error', { label: 'جزئیات', onClick: () => setExportOpen(true) });
  }, [renderStatus, exportOpen, toast]);

  const timelineMounted = isDesktop ? timelineOpen : panel === 'timeline';
  useEditorShortcuts(!timelineMounted);

  const exportBadge = renderStatus === 'queued' || renderStatus === 'running' ? 'rendering' : renderStatus === 'succeeded' ? 'ready' : null;
  const activePanel = !isDesktop || panel !== 'timeline' ? panel : 'captions';
  const navItems = NAV.filter((n) => (isDesktop ? !n.mobileOnly : true));

  return (
    <div className="flex h-dvh flex-col bg-bg text-fg" data-testid="editor-shell">
      <EditorToolbar onExport={() => setExportOpen(true)} onHistory={() => setHistoryOpen(true)} timelineOpen={timelineOpen} onToggleTimeline={toggleTimeline} exportBadge={exportBadge} showTimelineToggle={isDesktop} />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {isDesktop ? (
        <nav aria-label="ابزارها" className="hidden w-[84px] shrink-0 flex-col gap-1 overflow-y-auto border-e border-border bg-surface py-2 lg:flex">
          {navItems.map((n) => (
            <NavButton key={n.id} item={n} active={activePanel === n.id} onClick={() => choosePanel(n.id)} dot={n.id === 'clip' && selection.length > 0} />
          ))}
        </nav>
        ) : null}

        <main className="order-1 flex shrink-0 flex-col gap-2 border-b border-border bg-surface-muted/60 px-3 pb-2 pt-3 lg:order-3 lg:min-w-0 lg:flex-1 lg:border-b-0 lg:px-6 lg:pb-4 lg:pt-5">
          <PreviewStage aspect={doc.aspect} />
          <div className="mx-auto flex w-full max-w-[560px] items-center gap-3">
            <PreviewControls />
          </div>
          <div className="mx-auto hidden items-center gap-3 lg:flex">
            <AspectSwitch />
          </div>
        </main>

        <aside
          className={cn('order-2 min-h-0 flex-1 overflow-y-auto overscroll-contain bg-surface lg:w-[400px] lg:flex-none lg:border-e lg:border-border xl:w-[440px]')}
          aria-label={NAV.find((n) => n.id === activePanel)?.title}
          data-testid="editor-panel"
          data-panel={activePanel}
        >
          <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-surface/95 px-4 py-3 backdrop-blur">
            <h2 className="text-sm font-bold">{NAV.find((n) => n.id === activePanel)?.title}</h2>
            <div className="flex items-center gap-2 lg:hidden">
              {activePanel === 'style' || activePanel === 'captions' ? <AspectSwitch /> : <SaveIndicator />}
            </div>
          </div>
          <div className={cn('p-4', activePanel === 'timeline' && 'p-0')}>
            <PanelBody id={activePanel} />
          </div>
        </aside>
      </div>

      {isDesktop && timelineOpen ? (
        <div className="hidden h-[300px] shrink-0 border-t border-border bg-surface lg:block" data-testid="timeline-dock">
          <TimelineMount className="h-full" />
        </div>
      ) : null}

      {!isDesktop ? (
      <nav aria-label="ابزارها" className="flex shrink-0 overflow-x-auto border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden" data-testid="mobile-tabs">
        {navItems.map((n) => (
          <NavButton key={n.id} item={n} active={activePanel === n.id} onClick={() => choosePanel(n.id)} dot={n.id === 'clip' && selection.length > 0} mobile />
        ))}
      </nav>
      ) : null}

      <ExportDialog open={exportOpen} onClose={() => setExportOpen(false)} />
      <VersionHistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} />
      <ConflictDialog />
    </div>
  );
}

function NavButton({ item, active, onClick, dot, mobile }: { item: NavItem; active: boolean; onClick(): void; dot?: boolean; mobile?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      title={item.title}
      data-testid={`nav-${item.id}`}
      className={cn(
        'relative flex flex-col items-center justify-center gap-1 font-medium transition-colors',
        mobile ? 'min-w-[60px] flex-1 px-1 py-2 text-[11px]' : 'mx-2 rounded-xl px-1 py-2.5 text-[11px]',
        active ? 'text-primary' : 'text-fg-muted hover:text-fg',
        active && !mobile && 'bg-brand-50 dark:bg-brand-950/50',
      )}
    >
      {item.icon}
      <span className="whitespace-nowrap">{item.label}</span>
      {dot ? <span className="absolute end-3 top-1.5 size-2 rounded-full bg-accent-500" aria-hidden="true" /> : null}
      {active && mobile ? <span className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-primary" aria-hidden="true" /> : null}
    </button>
  );
}

function PanelBody({ id }: { id: PanelId }) {
  switch (id) {
    case 'captions':
      return <CaptionsPanel />;
    case 'style':
      return <CaptionStylePanel />;
    case 'templates':
      return <TemplatesPanel />;
    case 'text':
      return <TextPanel />;
    case 'media':
      return <MediaPanel />;
    case 'music':
      return <MusicPanel />;
    case 'ai':
      return <AiPanel />;
    case 'clip':
      return <InspectorPanel />;
    case 'timeline':
      return <TimelineMount className="h-[min(420px,52dvh)]" />;
  }
}

/** Aspect-correct preview box that fits the available space (container query units). */
function PreviewStage({ aspect }: { aspect: Aspect }) {
  const { doc, assetUrls, watermark, brandKit, playback } = useEditor();
  const [w, h] = aspect.split(':').map(Number) as [number, number];
  return (
    <div className="h-[38dvh] min-h-[220px] w-full lg:h-auto lg:min-h-0 lg:flex-1" style={{ containerType: 'size' }}>
      <div className="mx-auto h-full" style={{ width: `min(100cqw, calc(100cqh * ${w} / ${h}))`, maxHeight: `calc(100cqw * ${h} / ${w})` }}>
        <PreviewPlayer doc={doc} assets={assetUrls} watermark={watermark} brandKit={brandKit} store={playback} className="size-full rounded-xl shadow-lg ring-1 ring-black/10" />
      </div>
    </div>
  );
}

function PreviewControls() {
  const { playback } = useEditor();
  return <PlayerControls store={playback} className="flex-1" compact />;
}

function useSelectedKind(): string | null {
  const { doc, selection } = useEditor();
  return useMemo(() => {
    if (selection.length !== 1) return null;
    for (const t of doc.tracks) for (const c of t.clips) if (c.id === selection[0]) return c.kind;
    return null;
  }, [doc, selection]);
}

function useTimelineSources() {
  const { library, templates } = useEditor();
  const assets = useMemo(() => library.map(toTimelineAsset).filter((a): a is NonNullable<typeof a> => a !== null), [library]);
  return { assets, templates };
}

/** The multi-track timeline (owned by the timeline module), wired to the editor state. */
function TimelineMount({ className }: { className?: string }) {
  const { doc, apply, playback, selection, setSelection, undo, redo, canUndo, canRedo, canEdit } = useEditor();
  const toast = useToast();
  const { assets, templates } = useTimelineSources();
  const docTime = usePlaybackState(playback, (s) => s.docTime);
  const playing = usePlaybackState(playback, (s) => s.playing);
  return (
    <Timeline
      doc={doc}
      onChange={apply}
      currentTime={docTime}
      onSeek={(t) => playback.controls.seekDoc(t)}
      playing={playing}
      onTogglePlay={() => playback.controls.toggle()}
      selection={selection}
      onSelect={setSelection}
      assets={assets}
      templates={templates}
      onUndo={undo}
      onRedo={redo}
      canUndo={canUndo}
      canRedo={canRedo}
      onError={(m) => toast.show(m, 'error')}
      readOnly={!canEdit}
      className={className}
    />
  );
}

function InspectorPanel() {
  const { doc, apply, selection, canEdit } = useEditor();
  const toast = useToast();
  const { assets, templates } = useTimelineSources();
  if (!selection.length) {
    return <p className="rounded-lg bg-surface-muted p-4 text-center text-xs leading-6 text-fg-muted">یک کلیپ را روی خط زمان انتخاب کنید تا ویژگی‌هایش (زمان، سرعت، صدا، جابه‌جایی و گذار) اینجا نمایش داده شود.</p>;
  }
  return <ClipInspector doc={doc} selection={selection} onChange={apply} assets={assets} templates={templates} readOnly={!canEdit} onError={(m) => toast.show(m, 'error')} />;
}

/** Undo/redo/play shortcuts when the timeline (which has its own) is not mounted. */
function useEditorShortcuts(enabled: boolean) {
  const { undo, redo, playback } = useEditor();
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      // Undo/redo/play must not act on the document behind an open dialog.
      if (isBehindModal(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.code === 'KeyY') {
        e.preventDefault();
        redo();
      } else if (!mod && e.code === 'Space' && !(el && el.tagName === 'BUTTON')) {
        e.preventDefault();
        playback.controls.toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, undo, redo, playback]);
}
