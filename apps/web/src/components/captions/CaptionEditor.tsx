'use client';

/*
 * Caption editor: segments with word chips (click = seek, the word under the playhead is
 * highlighted while playing), inline segment retyping that keeps word timings, a word editor
 * (fix text, nudge timing, delete, split segment here), merge/shift/delete segment, search &
 * replace, global sync shift and spelling fixes.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { toPersianDigits, type CaptionSegment } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import { isApiError } from '@/lib/api';
import { captionAt } from '@/lib/preview';
import { usePlaybackState } from '@/components/preview/playback-store';
import { formatClock } from '@/components/preview/PlayerControls';
import { useEditor } from '@/components/editor/editor-context';
import { IconChevronLeft, IconChevronRight, IconClose, IconMerge, IconScissors, IconSearch, IconTrash, IconWand } from '@/components/editor/icons';
import { Button, inputClass, Spinner, useToast } from '@/components/editor/ui';
import {
  applyWordCorrections,
  deleteWord,
  editSegmentText,
  editWord,
  findInCaptions,
  mergeWithNext,
  normalizeCaptionWords,
  replaceInCaptions,
  segmentText,
  setWordTiming,
  shiftAll,
  shiftSegment,
  splitSegment,
  TIMING_STEP,
  withCaptions,
} from './ops';

const fmt = (t: number) => formatClock(t, true);

interface WordRef {
  segmentId: string;
  wordIndex: number;
}

export function CaptionEditor() {
  const { doc, apply, playback, canEdit, api, teamId } = useEditor();
  const toast = useToast();
  const segments = useMemo(() => doc.captions?.segments ?? [], [doc.captions?.segments]);
  const [selected, setSelected] = useState<WordRef | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [showSearch, setShowSearch] = useState(false);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [fixing, setFixing] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);

  const cursorKey = usePlaybackState(playback, (s) => {
    const c = captionAt(segments, s.docTime);
    return c ? `${c.segmentIndex}:${c.wordIndex}` : '';
  });
  const playing = usePlaybackState(playback, (s) => s.playing);
  const [activeSeg, activeWord] = cursorKey ? cursorKey.split(':').map(Number) : [-1, -1];

  // Keep the active line in view while playing.
  useEffect(() => {
    if (!playing || activeSeg === undefined || activeSeg < 0 || editing) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-seg-index="${activeSeg}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeSeg, playing, editing]);

  const commit = useCallback(
    (next: CaptionSegment[], label: string, coalesceKey?: string) => {
      apply(withCaptions(doc, { segments: next }), label, coalesceKey ? { coalesceKey } : undefined);
    },
    [apply, doc],
  );

  const seek = useCallback((t: number) => playback.controls.seekDoc(t + 0.001, { keepPlaying: true }), [playback]);

  const matches = useMemo(() => (showSearch && query.trim() ? findInCaptions(segments, query) : []), [showSearch, query, segments]);
  const matchedSegments = useMemo(() => new Set(matches.map((m) => m.segmentId)), [matches]);

  const onSpellFix = async () => {
    if (!segments.length) return;
    setFixing(true);
    try {
      const local = normalizeCaptionWords(segments);
      let next = local.segments;
      let changed = local.changed;
      try {
        const words = next.flatMap((s) => s.words.map((w) => w.text));
        const res = await api.spellFix({ words }, { teamId });
        const fixed = applyWordCorrections(next, res.corrections);
        next = fixed.segments;
        changed += fixed.changed;
      } catch (err) {
        if (!(isApiError(err) && (err.status === 404 || err.status === 501))) throw err;
      }
      if (changed) {
        commit(next, 'اصلاح املایی');
        toast.show(`${toPersianDigits(changed)} کلمه اصلاح شد؛ برای برگرداندن «واگرد» را بزنید.`, 'success');
      } else toast.show('غلط املایی پیدا نشد.', 'info');
    } catch (err) {
      toast.show(isApiError(err) ? err.messageFa : 'اصلاح املایی انجام نشد.', 'error');
    } finally {
      setFixing(false);
    }
  };

  const sel = selected ? segments.find((s) => s.id === selected.segmentId) : undefined;
  const selWord = sel && selected ? sel.words[selected.wordIndex] : undefined;
  useEffect(() => {
    if (selected && !selWord) setSelected(null);
  }, [selected, selWord]);

  return (
    <div className="flex flex-col gap-3" data-testid="caption-editor">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={showSearch ? 'primary' : 'secondary'} onClick={() => setShowSearch((v) => !v)} aria-pressed={showSearch} data-testid="caption-search-toggle">
          <IconSearch size={16} /> جست‌وجو و جایگزینی
        </Button>
        <Button size="sm" onClick={() => void onSpellFix()} loading={fixing} disabled={!canEdit || !segments.length} data-testid="caption-spellfix" title="اصلاح غلط‌های املایی و نیم‌فاصله‌ها با هوش مصنوعی (رایگان)">
          {!fixing ? <IconWand size={16} /> : null} اصلاح املایی هوشمند
        </Button>
        <div className="ms-auto flex items-center gap-1 text-xs text-fg-muted" title="جابه‌جایی همهٔ زیرنویس‌ها برای هماهنگی با صدا">
          <span>هم‌زمانی با صدا</span>
          <Button size="icon-sm" variant="ghost" aria-label="همهٔ زیرنویس‌ها زودتر" onClick={() => commit(shiftAll(segments, -TIMING_STEP), 'هم‌زمانی زیرنویس', 'caption-shift-all')} disabled={!canEdit}>
            <IconChevronRight size={16} />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="همهٔ زیرنویس‌ها دیرتر" onClick={() => commit(shiftAll(segments, TIMING_STEP), 'هم‌زمانی زیرنویس', 'caption-shift-all')} disabled={!canEdit}>
            <IconChevronLeft size={16} />
          </Button>
        </div>
      </div>

      {showSearch ? (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface-muted/60 p-3" data-testid="caption-search">
          <div className="grid grid-cols-2 gap-2">
            <input className={inputClass} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="جست‌وجو…" aria-label="عبارت جست‌وجو" data-autofocus />
            <input className={inputClass} value={replacement} onChange={(e) => setReplacement(e.target.value)} placeholder="جایگزین با…" aria-label="جایگزین" />
          </div>
          <div className="flex items-center justify-between text-xs text-fg-muted">
            <span aria-live="polite">{query.trim() ? `${toPersianDigits(matches.length)} مورد پیدا شد` : 'ی/ي و ک/ك یکسان در نظر گرفته می‌شوند.'}</span>
            <Button
              size="sm"
              variant="primary"
              disabled={!matches.length || !canEdit}
              onClick={() => {
                const { segments: next, count } = replaceInCaptions(segments, query, replacement);
                if (!count) return;
                commit(next, 'جایگزینی در زیرنویس');
                toast.show(`${toPersianDigits(count)} مورد جایگزین شد.`, 'success');
              }}
            >
              جایگزینی همه
            </Button>
          </div>
        </div>
      ) : null}

      <ol ref={listRef} className="flex flex-col gap-2" aria-label="خطوط زیرنویس">
        {segments.map((seg, i) => (
          <SegmentRow
            key={seg.id}
            seg={seg}
            index={i}
            isLast={i === segments.length - 1}
            active={i === activeSeg}
            activeWord={i === activeSeg ? (activeWord ?? -1) : -1}
            highlighted={matchedSegments.has(seg.id)}
            editing={editing === seg.id}
            selectedWord={selected?.segmentId === seg.id ? selected.wordIndex : -1}
            canEdit={canEdit}
            onSeek={seek}
            onSelectWord={(wordIndex) => {
              setSelected({ segmentId: seg.id, wordIndex });
              seek(seg.words[wordIndex]!.start);
            }}
            onStartEdit={() => {
              setEditing(seg.id);
              setSelected(null);
            }}
            onEndEdit={() => setEditing(null)}
            onCommitText={(text) => {
              setEditing(null);
              if (text.trim() === segmentText(seg)) return;
              commit(editSegmentText(segments, seg.id, text), 'ویرایش متن زیرنویس');
            }}
            onMerge={() => commit(mergeWithNext(segments, seg.id), 'ادغام زیرنویس')}
            onShift={(d) => commit(shiftSegment(segments, seg.id, d), 'جابه‌جایی زیرنویس', `caption-shift-${seg.id}`)}
            onDelete={() => commit(segments.filter((s) => s.id !== seg.id), 'حذف خط زیرنویس')}
          />
        ))}
      </ol>

      {sel && selWord && selected ? (
        <WordEditor
          key={`${sel.id}:${selected.wordIndex}:${selWord.text}`}
          seg={sel}
          wordIndex={selected.wordIndex}
          canEdit={canEdit}
          onClose={() => setSelected(null)}
          onText={(text) => commit(editWord(segments, sel.id, selected.wordIndex, text), 'اصلاح کلمه')}
          onTiming={(t) => commit(setWordTiming(segments, sel.id, selected.wordIndex, t), 'زمان‌بندی کلمه', `word-time-${sel.id}-${selected.wordIndex}`)}
          onDelete={() => {
            commit(deleteWord(segments, sel.id, selected.wordIndex), 'حذف کلمه');
            setSelected(null);
          }}
          onSplit={() => {
            commit(splitSegment(segments, sel.id, selected.wordIndex), 'شکستن خط زیرنویس');
            setSelected(null);
          }}
          onSeek={seek}
        />
      ) : null}
    </div>
  );
}

interface SegmentRowProps {
  seg: CaptionSegment;
  index: number;
  isLast: boolean;
  active: boolean;
  activeWord: number;
  highlighted: boolean;
  editing: boolean;
  selectedWord: number;
  canEdit: boolean;
  onSeek(t: number): void;
  onSelectWord(i: number): void;
  onStartEdit(): void;
  onEndEdit(): void;
  onCommitText(text: string): void;
  onMerge(): void;
  onShift(delta: number): void;
  onDelete(): void;
}

const SegmentRow = memo(function SegmentRow(p: SegmentRowProps) {
  const [draft, setDraft] = useState(() => segmentText(p.seg));
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (p.editing) {
      setDraft(segmentText(p.seg));
      requestAnimationFrame(() => {
        area.current?.focus();
        area.current?.select();
      });
    }
  }, [p.editing, p.seg]);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      p.onCommitText(draft);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      p.onEndEdit();
    }
  };

  return (
    <li
      data-seg-index={p.index}
      data-testid="caption-segment"
      className={cn(
        'group rounded-xl border bg-surface p-3 transition-colors',
        p.active ? 'border-primary/60 bg-brand-50/60 dark:bg-brand-950/30' : 'border-border',
        p.highlighted && 'ring-2 ring-accent-400/70',
      )}
    >
      <div className="mb-2 flex items-center gap-2 text-[11px] text-fg-muted">
        <button type="button" onClick={() => p.onSeek(p.seg.start)} className="rounded-md px-1.5 py-0.5 tabular-nums hover:bg-surface-muted hover:text-fg" dir="ltr" title="پخش از این خط">
          {fmt(p.seg.start)} – {fmt(p.seg.end)}
        </button>
        {p.canEdit ? (
          <div className="ms-auto flex items-center gap-0.5 opacity-100 transition-opacity lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100">
            <IconAction label="زودتر (۰٫۱ ثانیه)" onClick={() => p.onShift(-TIMING_STEP)}>
              <IconChevronRight size={15} />
            </IconAction>
            <IconAction label="دیرتر (۰٫۱ ثانیه)" onClick={() => p.onShift(TIMING_STEP)}>
              <IconChevronLeft size={15} />
            </IconAction>
            {!p.isLast ? (
              <IconAction label="ادغام با خط بعد" onClick={p.onMerge}>
                <IconMerge size={15} />
              </IconAction>
            ) : null}
            <IconAction label="حذف خط" onClick={p.onDelete} danger>
              <IconTrash size={15} />
            </IconAction>
          </div>
        ) : null}
      </div>
      {p.editing ? (
        <div className="flex flex-col gap-2">
          <textarea
            ref={area}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            rows={2}
            aria-label="متن این خط"
            data-testid="caption-segment-input"
            className={cn(inputClass, 'h-auto min-h-16 py-2 text-base leading-8')}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-fg-muted">Enter ثبت · Esc انصراف · زمان کلمه‌های بی‌تغییر حفظ می‌شود</span>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={p.onEndEdit}>
                انصراف
              </Button>
              <Button size="sm" variant="primary" onClick={() => p.onCommitText(draft)} data-testid="caption-segment-save">
                ثبت
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-2">
          <p className="flex flex-1 flex-wrap gap-x-1 gap-y-1 text-[15px] leading-8">
            {p.seg.words.map((w, wi) => (
              <button
                key={wi}
                type="button"
                data-testid="caption-word"
                onClick={() => p.onSelectWord(wi)}
                aria-pressed={p.selectedWord === wi}
                title={`${fmt(w.start)} – ${fmt(w.end)}`}
                className={cn(
                  'rounded-md px-1 transition-colors',
                  wi === p.activeWord ? 'bg-accent-300 text-black dark:bg-accent-400' : 'hover:bg-surface-muted',
                  p.selectedWord === wi && 'ring-2 ring-primary',
                  w.confidence !== undefined && w.confidence < 0.6 && 'underline decoration-warning decoration-wavy underline-offset-4',
                )}
              >
                {w.text}
              </button>
            ))}
          </p>
          {p.canEdit ? (
            <Button size="sm" variant="ghost" onClick={p.onStartEdit} className="shrink-0 text-xs" data-testid="caption-segment-edit">
              ویرایش
            </Button>
          ) : null}
        </div>
      )}
    </li>
  );
});

function IconAction({ label, onClick, children, danger }: { label: string; onClick(): void; children: ReactNode; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={cn('grid size-7 place-items-center rounded-md hover:bg-surface-muted', danger ? 'hover:text-danger' : 'hover:text-fg')}>
      {children}
    </button>
  );
}

function WordEditor({
  seg,
  wordIndex,
  canEdit,
  onClose,
  onText,
  onTiming,
  onDelete,
  onSplit,
  onSeek,
}: {
  seg: CaptionSegment;
  wordIndex: number;
  canEdit: boolean;
  onClose(): void;
  onText(text: string): void;
  onTiming(t: { start?: number; end?: number }): void;
  onDelete(): void;
  onSplit(): void;
  onSeek(t: number): void;
}) {
  const word = seg.words[wordIndex]!;
  const [text, setText] = useState(word.text);
  const step = 0.05;
  return (
    <div className="sticky bottom-0 z-10 flex flex-col gap-3 rounded-xl border border-primary/40 bg-surface p-3 shadow-lg" data-testid="word-editor" role="group" aria-label="ویرایش کلمه">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold">اصلاح کلمه</span>
        <Button size="icon-sm" variant="ghost" onClick={onClose} aria-label="بستن">
          <IconClose size={16} />
        </Button>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() !== word.text) onText(text);
          onClose();
        }}
      >
        <input className={inputClass} value={text} onChange={(e) => setText(e.target.value)} disabled={!canEdit} aria-label="متن کلمه" data-testid="word-input" autoFocus />
        <Button type="submit" variant="primary" disabled={!canEdit} data-testid="word-save">
          ثبت
        </Button>
      </form>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <TimingField label="شروع" value={word.start} onDec={() => onTiming({ start: word.start - step })} onInc={() => onTiming({ start: word.start + step })} disabled={!canEdit} onSeek={() => onSeek(word.start)} />
        <TimingField label="پایان" value={word.end} onDec={() => onTiming({ end: word.end - step })} onInc={() => onTiming({ end: word.end + step })} disabled={!canEdit} onSeek={() => onSeek(Math.max(word.start, word.end - 0.2))} />
      </div>
      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onSplit} disabled={wordIndex === 0}>
            <IconScissors size={15} /> شکستن خط از این کلمه
          </Button>
          <Button size="sm" variant="ghost" className="text-danger" onClick={onDelete}>
            <IconTrash size={15} /> حذف کلمه
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function TimingField({ label, value, onDec, onInc, onSeek, disabled }: { label: string; value: number; onDec(): void; onInc(): void; onSeek(): void; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-1 rounded-lg bg-surface-muted px-2 py-1">
      <span className="text-fg-muted">{label}</span>
      <div className="flex items-center gap-1" dir="ltr">
        <button type="button" aria-label={`${label} زودتر`} onClick={onDec} disabled={disabled} className="grid size-6 place-items-center rounded hover:bg-surface disabled:opacity-40">
          −
        </button>
        <button type="button" onClick={onSeek} className="min-w-14 rounded px-1 text-center tabular-nums hover:bg-surface" title="پخش از اینجا">
          {formatClock(value, true)}
        </button>
        <button type="button" aria-label={`${label} دیرتر`} onClick={onInc} disabled={disabled} className="grid size-6 place-items-center rounded hover:bg-surface disabled:opacity-40">
          +
        </button>
      </div>
    </div>
  );
}

