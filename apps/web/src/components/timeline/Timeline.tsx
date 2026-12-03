'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { isClipAllowedOnTrack, type Clip, type ProjectDoc, type TemplateMeta, type Track, type TrackKind } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import {
  addTrack,
  CLIP_KIND_LABELS_FA,
  clipsInBox,
  clipsInRange,
  collectSnapPoints,
  createClipFromDragItem,
  deleteClips,
  duplicateClips,
  findClip,
  fitZoom,
  insertClip,
  isBehindModal,
  isEditableTarget,
  moveClips,
  moveTrack,
  OP_LABELS_FA,
  pruneSelection,
  removeTrack,
  resolveShortcut,
  selectAllClips,
  setTrackFlag,
  SNAP_THRESHOLD_PX,
  snapRange,
  snapTime,
  snapToFrame,
  splitClips,
  toggleSelection,
  trackDisplayName,
  trimClip,
  visibleRange,
  zoomAt,
  clampZoom,
  ZOOM_DEFAULT,
  type CollisionMode,
  type SnapPoint,
  type TimelineAsset,
  type TimelineCommand,
  type TimelineContext,
  type TimelineResult,
  type TrackFlag,
} from '@/lib/timeline';
import { ClipView, type ClipPointerMode } from './ClipView';
import { draggedKind, hasTimelineDragData, readTimelineDragData } from './dnd';
import {
  AUTOSCROLL_EDGE_PX,
  CAPTION_ROW_HEIGHT,
  DRAG_THRESHOLD_PX,
  HEADER_WIDTH,
  NEW_TRACK_ZONE_HEIGHT,
  reorderIndicatorY,
  reorderTargetRow,
  ROW_HEIGHT,
  RULER_HEIGHT,
  TAIL_SECONDS,
  trackIndexForRow,
} from './layout';
import { TimelineToolbar } from './TimelineToolbar';
import { TimeRuler } from './TimeRuler';
import { TrackHeader } from './TrackHeader';

/** `onChange` callback: the new document plus a Persian label for the undo history. */
export type TimelineChangeHandler = (doc: ProjectDoc, label: string, options?: { coalesceKey?: string }) => void;

export interface TimelineProps {
  /** The project document (controlled). */
  doc: ProjectDoc;
  /** Called once per committed edit (drag end, trim end, split, …), never during a drag. */
  onChange: TimelineChangeHandler;
  /** Playhead position in seconds. */
  currentTime: number;
  onSeek: (time: number) => void;
  playing?: boolean;
  onTogglePlay?: () => void;
  /** Selected clip ids (controlled). */
  selection: readonly string[];
  onSelect: (clipIds: string[]) => void;
  /** Media library entries: clip labels, thumbnails, drag & drop sources and media length for trim bounds. */
  assets?: readonly TimelineAsset[];
  /** Template metadata: motion clip labels and template drops. */
  templates?: readonly TemplateMeta[];
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  /** Persian error messages (rejected drop, locked track…); also shown in the status line. */
  onError?: (messageFa: string) => void;
  readOnly?: boolean;
  /** 'global' (default): shortcuts on window (ignored while typing in inputs). 'focus': only when the timeline has focus. */
  keyboard?: 'global' | 'focus';
  /** Initial zoom in px per second. */
  initialZoom?: number;
  className?: string;
}

type Interaction =
  | {
      kind: 'move';
      startX: number;
      startY: number;
      started: boolean;
      clipId: string;
      trackId: string;
      clipIds: string[];
      origStart: number;
      duration: number;
      grabOffset: number;
      clickSelect: string[] | null;
      points: SnapPoint[];
      result: TimelineResult | null;
    }
  | {
      kind: 'trim';
      startX: number;
      startY: number;
      started: boolean;
      clipId: string;
      edge: 'start' | 'end';
      grabOffset: number;
      points: SnapPoint[];
      result: TimelineResult | null;
    }
  | {
      kind: 'marquee';
      startX: number;
      startY: number;
      started: boolean;
      additive: boolean;
      base: readonly string[];
      startTime: number;
      startRowY: number;
    }
  | { kind: 'scrub'; startX: number; startY: number; started: boolean };

interface Preview {
  doc: ProjectDoc | null;
  snapTime: number | null;
  invalid: boolean;
  marquee: { x0: number; x1: number; y0: number; y1: number } | null;
}

interface DropState {
  time: number;
  /** Display row index (null = new-track zone). */
  row: number | null;
  valid: boolean;
}

const MESSAGE_MS = 3500;

export function Timeline(props: TimelineProps) {
  const {
    doc,
    onChange,
    currentTime,
    onSeek,
    playing = false,
    onTogglePlay,
    selection,
    onSelect,
    assets,
    templates,
    onUndo,
    onRedo,
    canUndo = false,
    canRedo = false,
    onError,
    readOnly = false,
    keyboard = 'global',
    initialZoom,
    className,
  } = props;

  const rootRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [pxPerSec, setPxPerSec] = useState(() => clampZoom(initialZoom ?? ZOOM_DEFAULT));
  const [view, setView] = useState({ scrollLeft: 0, width: 1200 });
  const [snap, setSnap] = useState(true);
  const [collision, setCollision] = useState<CollisionMode>('push');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [drop, setDrop] = useState<DropState | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const messageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingScroll = useRef<number | null>(null);

  const assetMap = useMemo(() => new Map((assets ?? []).map((a) => [a.id, a])), [assets]);
  const templateMap = useMemo(() => new Map((templates ?? []).map((t) => [t.id, t])), [templates]);
  const ctx = useMemo<TimelineContext>(() => ({ mediaDuration: (id) => assetMap.get(id)?.duration ?? null }), [assetMap]);

  const displayDoc = preview?.doc ?? doc;
  const rows = useMemo(() => [...displayDoc.tracks].reverse(), [displayDoc.tracks]);
  const captionSegments = displayDoc.captions?.segments ?? [];
  const captionRowHeight = captionSegments.length > 0 ? CAPTION_ROW_HEIGHT : 0;
  const totalSeconds = Math.max(displayDoc.duration, currentTime) + TAIL_SECONDS;
  const contentWidth = Math.max(view.width - HEADER_WIDTH, totalSeconds * pxPerSec);
  const range = visibleRange({ pxPerSec, scrollLeft: view.scrollLeft, width: Math.max(0, view.width - HEADER_WIDTH) });
  const selectedSet = useMemo(() => new Set(selection), [selection]);

  // Latest values for window-level handlers (pointer/keyboard) without re-subscribing.
  const latest = useRef({ doc, selection, currentTime, pxPerSec, snap, collision, readOnly, ctx, assets, templates, playing });
  latest.current = { doc, selection, currentTime, pxPerSec, snap, collision, readOnly, ctx, assets, templates, playing };
  const callbacks = useRef({ onChange, onSeek, onSelect, onTogglePlay, onUndo, onRedo, onError });
  callbacks.current = { onChange, onSeek, onSelect, onTogglePlay, onUndo, onRedo, onError };

  // Selection must not point at clips that vanished (undo, external edits).
  useEffect(() => {
    const pruned = pruneSelection(doc, selection);
    if (pruned !== selection) onSelect([...pruned]);
  }, [doc, selection, onSelect]);

  const showMessage = useCallback((msg: string) => {
    setMessage(msg);
    callbacks.current.onError?.(msg);
    if (messageTimer.current) clearTimeout(messageTimer.current);
    messageTimer.current = setTimeout(() => setMessage(null), MESSAGE_MS);
  }, []);
  useEffect(() => () => {
    if (messageTimer.current) clearTimeout(messageTimer.current);
  }, []);

  /** Commit an operation result: onChange + selection, or a Persian error message. */
  const commit = useCallback(
    (result: TimelineResult, label: string, options?: { coalesceKey?: string }) => {
      if (!result.ok) {
        if (result.error.code !== 'NOTHING_TO_DO') showMessage(result.error.messageFa);
        return false;
      }
      callbacks.current.onChange(result.doc, label, options?.coalesceKey ? { coalesceKey: options.coalesceKey } : undefined);
      if (result.selection) callbacks.current.onSelect(result.selection);
      return true;
    },
    [showMessage],
  );

  // ---------------------------------------------------------------------------
  // Viewport tracking (virtualization) and zoom
  // ---------------------------------------------------------------------------

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      setView((v) => (v.scrollLeft === el.scrollLeft && v.width === el.clientWidth ? v : { scrollLeft: el.scrollLeft, width: el.clientWidth }));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    el.addEventListener('scroll', schedule, { passive: true });
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', schedule);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  useLayoutEffect(() => {
    if (pendingScroll.current !== null && scrollRef.current) {
      scrollRef.current.scrollLeft = pendingScroll.current;
      pendingScroll.current = null;
    }
  }, [pxPerSec]);

  const applyZoom = useCallback((next: number, anchorPx?: number) => {
    const el = scrollRef.current;
    const L = latest.current;
    const width = el ? el.clientWidth - HEADER_WIDTH : 800;
    const scrollLeft = el?.scrollLeft ?? 0;
    const playheadPx = L.currentTime * L.pxPerSec - scrollLeft;
    const anchor = anchorPx ?? (playheadPx >= 0 && playheadPx <= width ? playheadPx : 0);
    const z = zoomAt({ pxPerSec: L.pxPerSec, scrollLeft, width }, next / L.pxPerSec, anchor);
    pendingScroll.current = z.scrollLeft;
    setPxPerSec(z.pxPerSec);
  }, []);

  const zoomToFit = useCallback(() => {
    const el = scrollRef.current;
    const width = el ? el.clientWidth - HEADER_WIDTH : 800;
    pendingScroll.current = 0;
    setPxPerSec(fitZoom(Math.max(latest.current.doc.duration, 1), width));
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      applyZoom(latest.current.pxPerSec * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - rect.left - HEADER_WIDTH);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [applyZoom]);

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !playing) return;
    const x = currentTime * pxPerSec;
    const visible = el.clientWidth - HEADER_WIDTH;
    if (x > el.scrollLeft + visible - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 80);
  }, [currentTime, playing, pxPerSec]);

  // ---------------------------------------------------------------------------
  // Geometry helpers
  // ---------------------------------------------------------------------------

  const timeAtClientX = useCallback((clientX: number) => {
    const body = bodyRef.current;
    if (!body) return 0;
    return (clientX - body.getBoundingClientRect().left - HEADER_WIDTH) / latest.current.pxPerSec;
  }, []);

  /** Display row index under clientY, -1 for the caption row/above, rows.length for the new-track zone. */
  const rowAtClientY = useCallback((clientY: number) => {
    const body = bodyRef.current;
    if (!body) return -1;
    const capH = (latest.current.doc.captions?.segments.length ?? 0) > 0 ? CAPTION_ROW_HEIGHT : 0;
    const y = clientY - body.getBoundingClientRect().top - capH;
    if (y < 0) return -1;
    return Math.floor(y / ROW_HEIGHT);
  }, []);

  const trackAtRow = useCallback((row: number): Track | null => {
    const tracks = latest.current.doc.tracks;
    if (row < 0 || row >= tracks.length) return null;
    return tracks[tracks.length - 1 - row] ?? null;
  }, []);

  // ---------------------------------------------------------------------------
  // Pointer interactions (window listeners + rAF throttling)
  // ---------------------------------------------------------------------------

  const interaction = useRef<Interaction | null>(null);
  const pointer = useRef({ clientX: 0, clientY: 0, altKey: false });
  const frame = useRef(0);

  const processFrame = useCallback(() => {
    frame.current = 0;
    const it = interaction.current;
    if (!it) return;
    const L = latest.current;
    const { clientX, clientY, altKey } = pointer.current;
    if (!it.started) {
      if (Math.hypot(clientX - it.startX, clientY - it.startY) < DRAG_THRESHOLD_PX) return;
      it.started = true;
    }
    const threshold = SNAP_THRESHOLD_PX / L.pxPerSec;
    const useSnap = L.snap && !altKey;
    let keepAnimating = false;

    if (it.kind === 'scrub') {
      callbacks.current.onSeek(Math.max(0, snapToFrame(timeAtClientX(clientX))));
    } else if (it.kind === 'move') {
      const candidate = timeAtClientX(clientX) - it.grabOffset;
      let start = snapToFrame(candidate);
      let snapAt: number | null = null;
      if (useSnap) {
        const s = snapRange(candidate, it.duration, it.points, threshold);
        if (s.point) {
          start = s.start;
          snapAt = s.point.time;
        }
      }
      const track = trackAtRow(rowAtClientY(clientY));
      const primary = findClip(L.doc, it.clipId);
      const target =
        track && primary && !track.locked && isClipAllowedOnTrack(track.kind, primary.clip.kind) ? track.id : it.trackId;
      const result = moveClips(L.doc, {
        clipIds: it.clipIds,
        primaryClipId: it.clipId,
        deltaTime: start - it.origStart,
        targetTrackId: target,
        collision: L.collision,
      });
      it.result = result;
      setPreview({
        doc: result.ok ? result.doc : null,
        snapTime: snapAt,
        invalid: !result.ok && result.error.code !== 'NOTHING_TO_DO',
        marquee: null,
      });
      keepAnimating = true;
    } else if (it.kind === 'trim') {
      let t = snapToFrame(timeAtClientX(clientX) - it.grabOffset);
      let snapAt: number | null = null;
      if (useSnap) {
        const s = snapTime(timeAtClientX(clientX) - it.grabOffset, it.points, threshold);
        if (s.point) {
          t = s.time;
          snapAt = s.time;
        }
      }
      const result = trimClip(L.doc, { clipId: it.clipId, edge: it.edge, time: t }, L.ctx);
      it.result = result;
      setPreview({ doc: result.ok ? result.doc : null, snapTime: snapAt, invalid: false, marquee: null });
      keepAnimating = true;
    } else if (it.kind === 'marquee') {
      const body = bodyRef.current;
      if (body) {
        const rect = body.getBoundingClientRect();
        const t0 = it.startTime;
        const t1 = Math.max(0, timeAtClientX(clientX));
        const y1 = clientY - rect.top;
        const capH = (L.doc.captions?.segments.length ?? 0) > 0 ? CAPTION_ROW_HEIGHT : 0;
        const r0 = Math.floor((Math.min(it.startRowY, y1) - capH) / ROW_HEIGHT);
        const r1 = Math.floor((Math.max(it.startRowY, y1) - capH) / ROW_HEIGHT);
        const ids = new Set<string>();
        for (let r = Math.max(0, r0); r <= r1; r++) {
          const tr = trackAtRow(r);
          if (tr) ids.add(tr.id);
        }
        const hits = clipsInBox(L.doc, ids, t0, t1);
        const next = it.additive ? [...new Set([...it.base, ...hits])] : hits;
        callbacks.current.onSelect(next);
        setPreview({
          doc: null,
          snapTime: null,
          invalid: false,
          marquee: {
            x0: HEADER_WIDTH + Math.min(t0, t1) * L.pxPerSec,
            x1: HEADER_WIDTH + Math.max(t0, t1) * L.pxPerSec,
            y0: Math.min(it.startRowY, y1),
            y1: Math.max(it.startRowY, y1),
          },
        });
        keepAnimating = true;
      }
    }

    // Auto-scroll near the horizontal edges while dragging.
    const el = scrollRef.current;
    if (keepAnimating && el) {
      const rect = el.getBoundingClientRect();
      const leftEdge = rect.left + HEADER_WIDTH;
      let dx = 0;
      if (clientX > rect.right - AUTOSCROLL_EDGE_PX) dx = Math.min(24, (clientX - (rect.right - AUTOSCROLL_EDGE_PX)) / 2);
      else if (clientX < leftEdge + AUTOSCROLL_EDGE_PX && el.scrollLeft > 0) dx = -Math.min(24, (leftEdge + AUTOSCROLL_EDGE_PX - clientX) / 2);
      if (dx !== 0) {
        el.scrollLeft += dx;
        frame.current = requestAnimationFrame(processFrame);
      }
    }
  }, [rowAtClientY, timeAtClientX, trackAtRow]);

  const onWindowPointerMove = useCallback(
    (e: PointerEvent) => {
      pointer.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
      if (!frame.current) frame.current = requestAnimationFrame(processFrame);
    },
    [processFrame],
  );

  const endInteraction = useRef<(e: PointerEvent, canceled: boolean) => void>(() => {});
  const onWindowPointerUp = useCallback((e: PointerEvent) => endInteraction.current(e, false), []);
  const onWindowPointerCancel = useCallback((e: PointerEvent) => endInteraction.current(e, true), []);

  const detach = useCallback(() => {
    window.removeEventListener('pointermove', onWindowPointerMove);
    window.removeEventListener('pointerup', onWindowPointerUp);
    window.removeEventListener('pointercancel', onWindowPointerCancel);
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = 0;
  }, [onWindowPointerMove, onWindowPointerUp, onWindowPointerCancel]);

  endInteraction.current = (e, canceled) => {
    const it = interaction.current;
    interaction.current = null;
    detach();
    if (it && !canceled) {
      pointer.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
      if (it.kind === 'move') {
        if (!it.started) {
          if (it.clickSelect) callbacks.current.onSelect(it.clickSelect);
        } else {
          interaction.current = it;
          processFrame();
          interaction.current = null;
          if (it.result) commit(it.result, OP_LABELS_FA.move);
        }
      } else if (it.kind === 'trim') {
        if (it.started) {
          interaction.current = it;
          processFrame();
          interaction.current = null;
          if (it.result) commit(it.result, OP_LABELS_FA.trim);
        }
      } else if (it.kind === 'marquee' && !it.started) {
        if (!it.additive) callbacks.current.onSelect([]);
        callbacks.current.onSeek(Math.max(0, snapToFrame(it.startTime)));
      }
    }
    setPreview(null);
  };

  useEffect(() => detach, [detach]);

  const begin = useCallback(
    (it: Interaction, e: ReactPointerEvent) => {
      detach();
      interaction.current = it;
      pointer.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
      window.addEventListener('pointermove', onWindowPointerMove);
      window.addEventListener('pointerup', onWindowPointerUp);
      window.addEventListener('pointercancel', onWindowPointerCancel);
    },
    [detach, onWindowPointerMove, onWindowPointerUp, onWindowPointerCancel],
  );

  /** Pointer presses call preventDefault (no text selection), so move focus explicitly: out of inspector inputs, onto the timeline. */
  const focusTimeline = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !rootRef.current?.contains(active)) active.blur();
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  const onClipPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>, clip: Clip, trackId: string, mode: ClipPointerMode) => {
      if (e.button !== 0) return;
      const L = latest.current;
      const loc = findClip(L.doc, clip.id);
      if (!loc) return;
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      e.preventDefault();
      focusTimeline();
      if (L.readOnly || loc.track.locked) {
        callbacks.current.onSelect(toggleSelection(L.selection, clip.id, additive));
        if (loc.track.locked && !L.readOnly) showMessage('این لایه قفل است؛ ابتدا قفل آن را باز کنید.');
        return;
      }
      if (mode === 'move') {
        let sel: readonly string[] = L.selection;
        let clickSelect: string[] | null = null;
        if (additive) {
          sel = toggleSelection(sel, clip.id, true);
          callbacks.current.onSelect([...sel]);
          if (!sel.includes(clip.id)) return;
        } else if (!sel.includes(clip.id)) {
          sel = [clip.id];
          callbacks.current.onSelect([clip.id]);
        } else if (sel.length > 1) {
          clickSelect = [clip.id];
        }
        const movable = sel.filter((id) => {
          const l = findClip(L.doc, id);
          return l !== null && !l.track.locked;
        });
        begin(
          {
            kind: 'move',
            startX: e.clientX,
            startY: e.clientY,
            started: false,
            clipId: clip.id,
            trackId,
            clipIds: movable,
            origStart: clip.start,
            duration: clip.duration,
            grabOffset: timeAtClientX(e.clientX) - clip.start,
            clickSelect,
            points: collectSnapPoints(L.doc, { playhead: L.currentTime, excludeClipIds: movable }),
            result: null,
          },
          e,
        );
      } else {
        if (!L.selection.includes(clip.id) || L.selection.length > 1) callbacks.current.onSelect([clip.id]);
        const edge = mode === 'trim-start' ? 'start' : 'end';
        const edgeTime = edge === 'start' ? clip.start : clip.start + clip.duration;
        begin(
          {
            kind: 'trim',
            startX: e.clientX,
            startY: e.clientY,
            started: false,
            clipId: clip.id,
            edge,
            grabOffset: timeAtClientX(e.clientX) - edgeTime,
            points: collectSnapPoints(L.doc, { playhead: L.currentTime, excludeClipIds: [clip.id] }),
            result: null,
          },
          e,
        );
      }
    },
    [begin, focusTimeline, showMessage, timeAtClientX],
  );

  const onClipKeySelect = useCallback((clipId: string, additive: boolean) => {
    callbacks.current.onSelect(toggleSelection(latest.current.selection, clipId, additive));
  }, []);

  const onBodyPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const target = e.target as Element;
      if (target.closest('[data-clip-id], [data-track-header], button, input, select')) return;
      const body = bodyRef.current;
      if (!body) return;
      e.preventDefault();
      focusTimeline();
      const L = latest.current;
      const t = Math.max(0, timeAtClientX(e.clientX));
      begin(
        {
          kind: 'marquee',
          startX: e.clientX,
          startY: e.clientY,
          started: false,
          additive: e.shiftKey || e.ctrlKey || e.metaKey,
          base: L.selection,
          startTime: t,
          startRowY: e.clientY - body.getBoundingClientRect().top,
        },
        e,
      );
    },
    [begin, focusTimeline, timeAtClientX],
  );

  const onRulerPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      callbacks.current.onSeek(Math.max(0, snapToFrame(timeAtClientX(e.clientX))));
      begin({ kind: 'scrub', startX: e.clientX, startY: e.clientY, started: true }, e);
    },
    [begin, timeAtClientX],
  );

  // ---------------------------------------------------------------------------
  // Drag & drop from the media library / templates
  // ---------------------------------------------------------------------------

  const dropTarget = useCallback(
    (e: ReactDragEvent<HTMLDivElement>): DropState => {
      const L = latest.current;
      const raw = Math.max(0, timeAtClientX(e.clientX));
      let time = snapToFrame(raw);
      if (L.snap) {
        const s = snapTime(raw, collectSnapPoints(L.doc, { playhead: L.currentTime }), SNAP_THRESHOLD_PX / L.pxPerSec);
        if (s.point) time = s.time;
      }
      const row = rowAtClientY(e.clientY);
      const kind = draggedKind(e.dataTransfer);
      const track = trackAtRow(row);
      if (!track) return { time, row: null, valid: true };
      const valid = !track.locked && (kind === null || isClipAllowedOnTrack(track.kind, kind));
      return { time, row, valid };
    },
    [rowAtClientY, timeAtClientX, trackAtRow],
  );

  const onDragOver = useCallback(
    (e: ReactDragEvent<HTMLDivElement>) => {
      if (latest.current.readOnly || !hasTimelineDragData(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      const next = dropTarget(e);
      setDrop((d) => (d && d.time === next.time && d.row === next.row && d.valid === next.valid ? d : next));
    },
    [dropTarget],
  );

  const onDragLeave = useCallback((e: ReactDragEvent<HTMLDivElement>) => {
    const related = e.relatedTarget as Node | null;
    if (!related || !e.currentTarget.contains(related)) setDrop(null);
  }, []);

  const onDrop = useCallback(
    (e: ReactDragEvent<HTMLDivElement>) => {
      setDrop(null);
      const L = latest.current;
      if (L.readOnly || !hasTimelineDragData(e.dataTransfer)) return;
      e.preventDefault();
      const item = readTimelineDragData(e.dataTransfer);
      const target = dropTarget(e);
      const sources: { assets?: readonly TimelineAsset[]; templates?: readonly TemplateMeta[] } = {};
      if (L.assets) sources.assets = L.assets;
      if (L.templates) sources.templates = L.templates;
      const clip = item ? createClipFromDragItem(item, target.time, sources, L.ctx) : null;
      if (!clip) {
        showMessage('این مورد را نمی‌توان روی تایم‌لاین قرار داد.');
        return;
      }
      const track = target.row === null ? null : trackAtRow(target.row);
      const trackId = track && !track.locked && isClipAllowedOnTrack(track.kind, clip.kind) ? track.id : undefined;
      const input: Parameters<typeof insertClip>[1] = { clip, collision: L.collision };
      if (trackId) input.trackId = trackId;
      commit(insertClip(L.doc, input, L.ctx), OP_LABELS_FA.insert);
    },
    [commit, dropTarget, showMessage, trackAtRow],
  );

  // ---------------------------------------------------------------------------
  // Commands (toolbar + keyboard)
  // ---------------------------------------------------------------------------

  const split = useCallback(() => {
    const L = latest.current;
    const atPlayhead = L.selection.filter((id) => {
      const loc = findClip(L.doc, id);
      return loc && loc.clip.start < L.currentTime && loc.clip.start + loc.clip.duration > L.currentTime;
    });
    // Selected clips under the playhead; with a selection elsewhere nothing is split (explicit error);
    // without a selection every unlocked clip under the playhead is split.
    const input: { time: number; clipIds?: string[] } = { time: L.currentTime };
    if (L.selection.length > 0) input.clipIds = atPlayhead;
    commit(splitClips(L.doc, input, L.ctx), OP_LABELS_FA.split);
  }, [commit]);

  const remove = useCallback(
    (ripple: boolean) => {
      const L = latest.current;
      if (L.selection.length === 0) return;
      commit(deleteClips(L.doc, { clipIds: L.selection, ripple }), ripple ? OP_LABELS_FA.rippleDelete : OP_LABELS_FA.delete);
    },
    [commit],
  );

  const duplicate = useCallback(() => {
    const L = latest.current;
    if (L.selection.length === 0) return;
    commit(duplicateClips(L.doc, { clipIds: L.selection, collision: L.collision }, L.ctx), OP_LABELS_FA.duplicate);
  }, [commit]);

  const runCommand = useCallback(
    (cmd: TimelineCommand): boolean => {
      const L = latest.current;
      const cb = callbacks.current;
      switch (cmd.type) {
        case 'play-pause':
          if (!cb.onTogglePlay) return false;
          cb.onTogglePlay();
          return true;
        case 'undo':
          if (!cb.onUndo) return false;
          cb.onUndo();
          return true;
        case 'redo':
          if (!cb.onRedo) return false;
          cb.onRedo();
          return true;
        case 'zoom':
          if (cmd.direction === 'fit') zoomToFit();
          else applyZoom(L.pxPerSec * (cmd.direction === 'in' ? 1.4 : 1 / 1.4));
          return true;
        case 'seek-edge':
          cb.onSeek(cmd.edge === 'start' ? 0 : L.doc.duration);
          return true;
        case 'deselect':
          if (L.selection.length === 0) return false;
          cb.onSelect([]);
          return true;
        case 'select-all':
          cb.onSelect(selectAllClips(L.doc));
          return true;
        case 'nudge':
          if (L.selection.length === 0 || L.readOnly) {
            cb.onSeek(Math.max(0, snapToFrame(L.currentTime + cmd.delta)));
            return true;
          }
          commit(moveClips(L.doc, { clipIds: L.selection, deltaTime: cmd.delta, collision: 'reject' }), OP_LABELS_FA.nudge, {
            coalesceKey: `nudge:${L.selection.join(',')}`,
          });
          return true;
        default:
          break;
      }
      if (L.readOnly) return false;
      switch (cmd.type) {
        case 'split':
          split();
          return true;
        case 'delete':
          if (L.selection.length === 0) return false;
          remove(cmd.ripple);
          return true;
        case 'duplicate':
          duplicate();
          return true;
        default:
          return false;
      }
    },
    [applyZoom, commit, duplicate, remove, split, zoomToFit],
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent | ReactKeyboardEvent) => {
      if (e.defaultPrevented || isEditableTarget(e.target) || isBehindModal(e.target)) return;
      // Let buttons handle Space/Enter themselves.
      if ((e.code === 'Space' || e.key === 'Enter') && (e.target as Element | null)?.closest?.('button, a, [role="menuitem"]')) return;
      const cmd = resolveShortcut(e);
      if (cmd && runCommand(cmd)) e.preventDefault();
    },
    [runCommand],
  );

  useEffect(() => {
    if (keyboard !== 'global') return;
    const handler = (e: KeyboardEvent) => onKeyDown(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [keyboard, onKeyDown]);

  // ---------------------------------------------------------------------------
  // Track actions
  // ---------------------------------------------------------------------------

  const onAddTrack = useCallback(
    (kind: TrackKind) => {
      const L = latest.current;
      // Audio goes to the back of the stack (bottom row); visual tracks to the front (top row).
      commit(addTrack(L.doc, kind === 'audio' ? { kind, index: 0 } : { kind }, L.ctx), OP_LABELS_FA.addTrack);
    },
    [commit],
  );
  const onToggleTrack = useCallback((trackId: string, flag: TrackFlag) => commit(setTrackFlag(latest.current.doc, trackId, flag), OP_LABELS_FA.trackFlag), [commit]);
  const onRemoveTrack = useCallback((trackId: string) => commit(removeTrack(latest.current.doc, trackId), OP_LABELS_FA.removeTrack), [commit]);

  // Track reorder: drag a header's grip up/down (pointer, so touch works too) or use ↑/↓ on it.
  const [trackDrag, setTrackDrag] = useState<{ trackId: string; fromRow: number; toRow: number } | null>(null);
  const endTrackDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endTrackDrag.current?.(), []);

  const onTrackReorderStart = useCallback(
    (trackId: string, e: ReactPointerEvent<HTMLElement>) => {
      if (latest.current.readOnly || e.button !== 0) return;
      const tracks = latest.current.doc.tracks;
      const index = tracks.findIndex((t) => t.id === trackId);
      if (index < 0 || tracks.length < 2) return;
      e.preventDefault();
      e.stopPropagation();
      endTrackDrag.current?.();
      const count = tracks.length;
      const fromRow = trackIndexForRow(index, count);
      const startY = e.clientY;
      let toRow = fromRow;
      let started = false;
      const onMove = (ev: PointerEvent) => {
        if (!started && Math.abs(ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
        started = true;
        toRow = reorderTargetRow(rowAtClientY(ev.clientY), count);
        setTrackDrag((d) => (d && d.toRow === toRow ? d : { trackId, fromRow, toRow }));
      };
      const finish = (apply: boolean) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey, true);
        endTrackDrag.current = null;
        setTrackDrag(null);
        if (apply && started && toRow !== fromRow) commit(moveTrack(latest.current.doc, trackId, trackIndexForRow(toRow, count)), OP_LABELS_FA.moveTrack);
      };
      const onUp = () => finish(true);
      const onCancel = () => finish(false);
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        ev.preventDefault();
        ev.stopPropagation();
        finish(false);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey, true);
      endTrackDrag.current = () => finish(false);
    },
    [commit, rowAtClientY],
  );

  const onTrackReorderStep = useCallback(
    (trackId: string, step: -1 | 1) => {
      const tracks = latest.current.doc.tracks;
      const index = tracks.findIndex((t) => t.id === trackId);
      if (index < 0) return;
      // Rows run front-most first, so one row up is one index towards the end of doc.tracks.
      if (commit(moveTrack(latest.current.doc, trackId, index - step), OP_LABELS_FA.moveTrack)) {
        requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>(`[data-track-grip="${CSS.escape(trackId)}"]`)?.focus());
      }
    },
    [commit],
  );

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const clipLabel = (clip: Clip): string => {
    switch (clip.kind) {
      case 'text':
        return clip.text.trim() || CLIP_KIND_LABELS_FA.text;
      case 'motion':
        return templateMap.get(clip.templateId)?.nameFa ?? clip.templateId;
      default:
        return assetMap.get(clip.assetId)?.nameFa ?? CLIP_KIND_LABELS_FA[clip.kind];
    }
  };

  const playheadX = HEADER_WIDTH + currentTime * pxPerSec;
  const bodyHeight = captionRowHeight + rows.length * ROW_HEIGHT + (rows.length === 0 ? NEW_TRACK_ZONE_HEIGHT * 2 : NEW_TRACK_ZONE_HEIGHT);

  return (
    <section
      ref={rootRef}
      aria-label="تایم‌لاین"
      data-testid="timeline"
      tabIndex={-1}
      onKeyDown={keyboard === 'focus' ? onKeyDown : undefined}
      className={cn('flex min-h-0 flex-col overflow-hidden bg-surface text-fg outline-none', className)}
    >
      <TimelineToolbar
        playing={playing}
        onTogglePlay={onTogglePlay}
        currentTime={currentTime}
        duration={doc.duration}
        readOnly={readOnly}
        hasSelection={selection.length > 0}
        onSplit={split}
        onDelete={remove}
        onDuplicate={duplicate}
        onUndo={onUndo}
        onRedo={onRedo}
        canUndo={canUndo}
        canRedo={canRedo}
        onAddTrack={onAddTrack}
        snap={snap}
        onSnapChange={setSnap}
        collision={collision}
        onCollisionChange={setCollision}
        pxPerSec={pxPerSec}
        onZoom={(z) => applyZoom(z)}
        onZoomFit={zoomToFit}
      />

      <div ref={scrollRef} dir="ltr" data-testid="timeline-scroll" data-px-per-sec={pxPerSec} className="relative min-h-0 flex-1 overflow-auto overscroll-contain bg-bg">
        <div className="relative" style={{ width: HEADER_WIDTH + contentWidth, minHeight: '100%' }}>
          {/* Ruler row */}
          <div className="sticky top-0 z-20 flex" style={{ height: RULER_HEIGHT }}>
            <div
              dir="rtl"
              className="sticky left-0 z-30 flex shrink-0 items-center border-b border-e border-border bg-surface px-3 text-xs font-medium text-fg-muted"
              style={{ width: HEADER_WIDTH, height: RULER_HEIGHT }}
            >
              لایه‌ها
            </div>
            <TimeRuler pxPerSec={pxPerSec} from={range.from} to={range.to} width={contentWidth} onPointerDown={onRulerPointerDown} />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 z-10"
              style={{ left: playheadX, height: RULER_HEIGHT, transform: 'translateX(-50%)' }}
            >
              <div className="h-3 w-3.5 rounded-b-sm bg-danger" style={{ clipPath: 'polygon(0 0, 100% 0, 100% 60%, 50% 100%, 0 60%)' }} />
            </div>
          </div>

          {/* Body: caption row, track rows, new-track zone */}
          <div
            ref={bodyRef}
            className="relative"
            style={{ height: bodyHeight }}
            onPointerDown={onBodyPointerDown}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
          >
            {captionRowHeight > 0 ? (
              <div className="flex" style={{ height: CAPTION_ROW_HEIGHT }}>
                <div
                  dir="rtl"
                  className="sticky left-0 z-10 flex shrink-0 items-center border-b border-e border-border bg-surface px-3 text-xs font-medium text-fg-muted"
                  style={{ width: HEADER_WIDTH }}
                >
                  زیرنویس
                </div>
                <div className="relative border-b border-border bg-surface-muted/60" style={{ width: contentWidth }} data-testid="caption-lane">
                  {captionSegments
                    .filter((s) => s.start < range.to && s.end > range.from)
                    .map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        dir="rtl"
                        title={s.words.map((w) => w.text).join(' ')}
                        onClick={() => onSeek(s.start)}
                        className="absolute top-1 bottom-1 truncate rounded bg-fg/10 px-1.5 text-right text-[10px] leading-4 text-fg-muted hover:bg-fg/20"
                        style={{ left: s.start * pxPerSec, width: Math.max(2, (s.end - s.start) * pxPerSec - 1) }}
                      >
                        {s.words.map((w) => w.text).join(' ')}
                      </button>
                    ))}
                </div>
              </div>
            ) : null}

            {rows.map((track, row) => {
              const dropHere = drop && drop.row === row;
              return (
                <div key={track.id} className={cn('flex', trackDrag?.trackId === track.id && 'opacity-70')} style={{ height: ROW_HEIGHT }} data-row={row}>
                  <TrackHeader
                    track={track}
                    name={trackDisplayName(displayDoc, track)}
                    readOnly={readOnly}
                    onToggle={onToggleTrack}
                    onRemove={onRemoveTrack}
                    onReorderStart={onTrackReorderStart}
                    onReorderStep={onTrackReorderStep}
                    dragging={trackDrag?.trackId === track.id}
                    canMoveUp={row > 0}
                    canMoveDown={row < rows.length - 1}
                  />
                  <div
                    data-lane={track.id}
                    data-track-kind={track.kind}
                    className={cn(
                      'relative border-b border-border',
                      row % 2 === 0 ? 'bg-surface-muted/40' : 'bg-transparent',
                      track.hidden && 'opacity-45',
                      dropHere && (drop.valid ? 'bg-primary/10' : 'bg-danger/10'),
                    )}
                    style={{
                      width: contentWidth,
                      backgroundImage: track.locked ? 'repeating-linear-gradient(135deg, transparent 0 8px, rgb(127 127 127 / .12) 8px 16px)' : undefined,
                    }}
                  >
                    {clipsInRange(track, range.from, range.to).map((clip) => (
                      <ClipView
                        key={clip.id}
                        clip={clip}
                        trackId={track.id}
                        pxPerSec={pxPerSec}
                        label={clipLabel(clip)}
                        thumbnailUrl={clip.kind === 'video' || clip.kind === 'image' ? assetMap.get(clip.assetId)?.thumbnailUrl : null}
                        selected={selectedSet.has(clip.id)}
                        locked={Boolean(track.locked) || readOnly}
                        muted={Boolean(track.muted)}
                        onPointerDown={onClipPointerDown}
                        onKeySelect={onClipKeySelect}
                      />
                    ))}
                  </div>
                </div>
              );
            })}

            <div className="flex" style={{ height: rows.length === 0 ? NEW_TRACK_ZONE_HEIGHT * 2 : NEW_TRACK_ZONE_HEIGHT }}>
              <div className="sticky left-0 z-10 shrink-0 border-e border-border bg-surface" style={{ width: HEADER_WIDTH }} />
              <div
                dir="rtl"
                data-testid="new-track-zone"
                className={cn(
                  'flex items-center px-4 text-xs text-fg-muted',
                  drop && drop.row === null ? 'bg-primary/10 text-primary' : '',
                )}
                style={{ width: contentWidth }}
              >
                <span className="sticky" style={{ right: 16 }}>
                  {rows.length === 0 ? 'برای شروع، ویدیو، تصویر، صدا یا قالبی را از کتابخانه به اینجا بکشید.' : 'برای ساختن لایهٔ تازه، اینجا رها کنید.'}
                </span>
              </div>
            </div>

            {trackDrag && trackDrag.toRow !== trackDrag.fromRow ? (
              <div
                aria-hidden="true"
                data-testid="track-drop-indicator"
                className="pointer-events-none absolute right-0 left-0 z-30 h-0.5 -translate-y-1/2 bg-primary shadow-[0_0_0_2px_rgb(116_68_251/0.25)]"
                style={{ top: captionRowHeight + reorderIndicatorY(trackDrag.fromRow, trackDrag.toRow) }}
              />
            ) : null}

            {/* Overlays */}
            <div
              aria-hidden="true"
              data-testid="playhead"
              data-time={currentTime}
              className="pointer-events-none absolute top-0 bottom-0 z-[5] w-0.5 -translate-x-1/2 bg-danger"
              style={{ left: playheadX }}
            />
            {preview?.snapTime !== null && preview?.snapTime !== undefined ? (
              <div
                aria-hidden="true"
                data-testid="snap-guide"
                className="pointer-events-none absolute top-0 bottom-0 z-[6] border-l border-dashed border-accent-400"
                style={{ left: HEADER_WIDTH + preview.snapTime * pxPerSec }}
              />
            ) : null}
            {drop ? (
              <div
                aria-hidden="true"
                className={cn('pointer-events-none absolute top-0 bottom-0 z-[6] w-0.5', drop.valid ? 'bg-primary' : 'bg-danger')}
                style={{ left: HEADER_WIDTH + drop.time * pxPerSec }}
              />
            ) : null}
            {preview?.marquee ? (
              <div
                aria-hidden="true"
                data-testid="marquee"
                className="pointer-events-none absolute z-[7] rounded border border-primary bg-primary/15"
                style={{ left: preview.marquee.x0, width: preview.marquee.x1 - preview.marquee.x0, top: preview.marquee.y0, height: preview.marquee.y1 - preview.marquee.y0 }}
              />
            ) : null}
          </div>
        </div>
      </div>

      <div dir="rtl" aria-live="polite" className="flex h-7 shrink-0 items-center gap-3 border-t border-border bg-surface px-3 text-xs" data-testid="timeline-status">
        {message ? (
          <span className="font-medium text-danger">{message}</span>
        ) : preview?.invalid ? (
          <span className="font-medium text-danger">این جابه‌جایی مجاز نیست.</span>
        ) : (
          <span className="text-fg-muted">
            {selection.length > 0 ? `${selection.length.toLocaleString('fa-IR')} کلیپ انتخاب شده` : 'کلیپی انتخاب نشده'}
            <span className="mx-2 opacity-50">•</span>
            برای جابه‌جایی بکشید؛ لبه‌ها را برای کوتاه‌کردن بکشید؛ Alt چسبندگی را موقتاً خاموش می‌کند.
          </span>
        )}
      </div>
    </section>
  );
}
