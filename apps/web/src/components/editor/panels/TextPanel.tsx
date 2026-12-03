'use client';

/*
 * Free text overlays: presets added at the playhead (or dragged onto the timeline) and an editor
 * for the selected text clip (content, font, size, weight, colours, alignment, entry animation).
 */
import { useMemo } from 'react';
import { FONT_FAMILIES, toPersianDigits, type TextAlign, type TextClip, type TextStyle } from '@tadvingari/shared';
import { TEXT_ANIMATION_IDS, TEXT_ANIMATION_LABELS_FA } from '@tadvingari/composer';
import { createTextClip } from '@/lib/timeline';
import { setTimelineDragData } from '@/components/timeline';
import { cn } from '@/lib/cn';
import { addClip, getClip, patchClip, removeClip, timelineContext, toHex } from '../doc-actions';
import { useEditor } from '../editor-context';
import { IconPlus, IconTrash } from '../icons';
import { Button, Card, inputClass, PanelSection, Segmented, Switch, useToast } from '../ui';

interface TextPreset {
  id: string;
  labelFa: string;
  text: string;
  style: Partial<TextStyle>;
  animation: string;
}

export const TEXT_PRESETS: readonly TextPreset[] = [
  { id: 'title', labelFa: 'تیتر بزرگ', text: 'تیتر اصلی', style: { fontSize: 110, fontWeight: 900 }, animation: 'pop' },
  { id: 'subtitle', labelFa: 'زیرتیتر', text: 'یک جملهٔ کوتاه', style: { fontSize: 64, fontWeight: 500 }, animation: 'fade' },
  { id: 'label', labelFa: 'برچسب رنگی', text: 'جدید', style: { fontSize: 56, fontWeight: 800, background: '#6d4aff' }, animation: 'slide-up' },
  { id: 'highlight', labelFa: 'تأکید زرد', text: 'نکتهٔ مهم', style: { fontSize: 72, fontWeight: 800, color: '#111111', background: '#FFD400' }, animation: 'pop' },
  { id: 'outline', labelFa: 'دورخط‌دار', text: 'متن دورخط', style: { fontSize: 88, fontWeight: 900, stroke: { color: '#000000', width: 6 } }, animation: 'fade' },
  { id: 'note', labelFa: 'توضیح کوچک', text: 'توضیح تکمیلی', style: { fontSize: 44, fontWeight: 400, background: 'rgba(0,0,0,0.55)' }, animation: 'fade' },
];

const FONT_LABELS: Record<string, string> = { Vazirmatn: 'وزیرمتن', Shabnam: 'شبنم', Sahel: 'ساحل', Samim: 'صمیم' };
const ALIGN_LABELS: Record<TextAlign, string> = { right: 'راست', center: 'وسط', left: 'چپ' };

function presetAnimation(id: string): string {
  return (TEXT_ANIMATION_IDS as readonly string[]).includes(id) ? id : 'fade';
}

export function TextPanel() {
  const { doc, apply, canEdit, playback, selection, setSelection, library } = useEditor();
  const toast = useToast();
  const selected = getClip(doc, selection.length === 1 ? selection[0] : null);
  const selectedText = selected?.kind === 'text' ? selected : null;

  const add = (p: TextPreset) => {
    const clip = { ...createTextClip({ start: playback.get().docTime, text: p.text, style: p.style }), animation: presetAnimation(p.animation) };
    const r = addClip(doc, clip, timelineContext(library));
    if (!r.ok) return toast.show(r.messageFa, 'error');
    apply(r.doc, `افزودن متن «${p.labelFa}»`);
    if (r.clipId) setSelection([r.clipId]);
  };

  return (
    <div className="flex flex-col gap-5" data-testid="text-panel">
      {selectedText ? <TextClipEditor clip={selectedText} onDone={() => setSelection([])} /> : null}
      <PanelSection title="افزودن متن" description="متن در زمان فعلی پخش اضافه می‌شود؛ می‌توانید آن را روی خط زمان هم بکشید.">
        <ul className="grid grid-cols-2 gap-2.5">
          {TEXT_PRESETS.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                data-testid={`text-preset-${p.id}`}
                disabled={!canEdit}
                draggable={canEdit}
                onDragStart={(e) => setTimelineDragData(e.dataTransfer, { type: 'text', text: p.text, style: p.style }, 'text')}
                onClick={() => add(p)}
                className="group relative flex h-20 w-full items-center justify-center overflow-hidden rounded-xl bg-[#1d1830] px-2 text-center transition hover:ring-2 hover:ring-primary disabled:opacity-60"
              >
                <span
                  className="truncate rounded-md px-1.5"
                  style={{
                    color: p.style.color ?? '#ffffff',
                    background: p.style.background ?? 'transparent',
                    fontWeight: p.style.fontWeight ?? 700,
                    fontSize: Math.max(12, Math.min(22, (p.style.fontSize ?? 72) / 4.5)),
                    WebkitTextStroke: p.style.stroke ? `1px ${p.style.stroke.color}` : undefined,
                  }}
                >
                  {p.text}
                </span>
                <span className="absolute bottom-1 start-2 text-[10px] text-white/70">{p.labelFa}</span>
                <span className="absolute end-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-primary text-white opacity-0 transition group-hover:opacity-100">
                  <IconPlus size={14} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </PanelSection>
    </div>
  );
}

function TextClipEditor({ clip, onDone }: { clip: TextClip; onDone(): void }) {
  const { doc, apply, canEdit } = useEditor();
  const toast = useToast();
  const style = clip.style;
  const animations = useMemo(() => TEXT_ANIMATION_IDS.map((id) => ({ id, label: TEXT_ANIMATION_LABELS_FA[id] ?? id })), []);

  const change = (patch: { text?: string; style?: Partial<TextStyle>; animation?: string }, labelFa: string, coalesceKey?: string) => {
    const r = patchClip(doc, clip.id, patch);
    if (!r.ok) return toast.show(r.messageFa, 'error');
    apply(r.doc, labelFa, coalesceKey ? { coalesceKey: `${coalesceKey}:${clip.id}` } : undefined);
  };

  return (
    <Card testId="text-editor" className="border-primary/40">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold">ویرایش متن</h3>
        <div className="flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="حذف متن"
            disabled={!canEdit}
            onClick={() => {
              const r = removeClip(doc, clip.id);
              if (r.ok) apply(r.doc, 'حذف متن');
              else toast.show(r.messageFa, 'error');
            }}
          >
            <IconTrash size={16} />
          </Button>
          <Button size="sm" variant="secondary" onClick={onDone}>
            تمام
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <textarea
          aria-label="متن"
          data-testid="text-content"
          className={cn(inputClass, 'h-auto min-h-20 py-2 leading-7')}
          value={clip.text}
          disabled={!canEdit}
          onChange={(e) => change({ text: e.target.value }, 'ویرایش متن', 'text')}
        />
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-xs text-fg-muted">
            قلم
            <select className={inputClass} value={style.fontFamily} disabled={!canEdit} onChange={(e) => change({ style: { fontFamily: e.target.value } }, 'قلم متن')}>
              {FONT_FAMILIES.map((f) => (
                <option key={f} value={f}>
                  {FONT_LABELS[f] ?? f}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-fg-muted">
            پویانمایی ورود
            <select className={inputClass} value={clip.animation} disabled={!canEdit} onChange={(e) => change({ animation: e.target.value }, 'پویانمایی متن')}>
              {animations.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="flex items-center gap-3 text-xs text-fg-muted">
          <span className="w-12 shrink-0">اندازه</span>
          <input
            type="range"
            min={20}
            max={200}
            step={2}
            dir="ltr"
            value={style.fontSize}
            disabled={!canEdit}
            onChange={(e) => change({ style: { fontSize: Number(e.target.value) } }, 'اندازهٔ متن', 'size')}
            className="flex-1 accent-[var(--primary)]"
          />
          <span className="w-10 text-end tabular-nums">{toPersianDigits(style.fontSize)}</span>
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented<TextAlign>
            ariaLabel="چینش متن"
            size="sm"
            value={style.align}
            disabled={!canEdit}
            onChange={(align) => change({ style: { align } }, 'چینش متن')}
            options={(['right', 'center', 'left'] as const).map((a) => ({ value: a, label: ALIGN_LABELS[a] }))}
          />
          <label className="flex items-center gap-2 text-xs text-fg-muted">
            پررنگ
            <Switch checked={style.fontWeight >= 700} disabled={!canEdit} label="پررنگ" onChange={(b) => change({ style: { fontWeight: b ? 800 : 400 } }, 'وزن قلم')} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-xs text-fg-muted">
            رنگ متن
            <input type="color" className="size-8 cursor-pointer rounded-lg border border-border bg-transparent p-0.5" value={toHex(style.color, '#ffffff')} disabled={!canEdit} onChange={(e) => change({ style: { color: e.target.value } }, 'رنگ متن', 'color')} />
          </label>
          <label className="flex items-center gap-2 text-xs text-fg-muted">
            پس‌زمینه
            <Switch checked={!!style.background} disabled={!canEdit} label="پس‌زمینه" onChange={(b) => change({ style: { background: b ? '#6d4aff' : null } }, 'پس‌زمینهٔ متن')} />
          </label>
          {style.background ? (
            <input
              type="color"
              aria-label="رنگ پس‌زمینه"
              className="size-8 cursor-pointer rounded-lg border border-border bg-transparent p-0.5"
              value={toHex(style.background, '#6d4aff')}
              disabled={!canEdit}
              onChange={(e) => change({ style: { background: e.target.value } }, 'پس‌زمینهٔ متن', 'bg')}
            />
          ) : null}
        </div>
      </div>
    </Card>
  );
}
