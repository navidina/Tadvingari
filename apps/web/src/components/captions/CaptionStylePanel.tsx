'use client';

/*
 * Caption look: 10 animated caption templates with live thumbnails (the user's own first line),
 * position, size, highlight colour and visibility.
 */
import { useMemo } from 'react';
import { CAPTION_POSITIONS, toPersianDigits, type CaptionPosition } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import { TemplateThumbnail } from '@/components/preview/TemplateThumbnail';
import { useEditor } from '@/components/editor/editor-context';
import { IconCheck } from '@/components/editor/icons';
import { PanelSection, Segmented, Switch, useToast } from '@/components/editor/ui';
import { DEFAULT_CAPTIONS, withCaptions } from './ops';

const POSITION_LABELS: Record<CaptionPosition, string> = { bottom: 'پایین', center: 'وسط', top: 'بالا' };
const SWATCHES = ['#FFD400', '#F5890B', '#22C55E', '#38BDF8', '#F472B6', '#FFFFFF'];

export function CaptionStylePanel() {
  const { doc, apply, templates, plan, canEdit } = useEditor();
  const toast = useToast();
  const captionTemplates = useMemo(() => templates.filter((t) => t.kind === 'caption'), [templates]);
  const cfg = doc.captions ?? { ...DEFAULT_CAPTIONS, segments: [] };
  const sample = doc.captions?.segments[0] ?? null;
  const hasCaptions = !!doc.captions?.segments.length;

  return (
    <div className="flex flex-col gap-6" data-testid="caption-style-panel">
      {!hasCaptions ? <p className="rounded-lg bg-surface-muted p-3 text-xs leading-6 text-fg-muted">پس از ساخت زیرنویس، سبک انتخابی روی ویدیو اعمال می‌شود. پیش‌نمایش‌ها با متن نمونه نشان داده شده‌اند.</p> : null}
      <PanelSection title="انتخاب سبک" description="روی هر سبک بروید تا پویانمایی‌اش را ببینید.">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
          {captionTemplates.map((t) => {
            const selected = cfg.styleId === t.id;
            const locked = t.premium && plan === 'free';
            return (
              <li key={t.id}>
                <button
                  type="button"
                  data-testid={`caption-style-${t.id}`}
                  aria-pressed={selected}
                  disabled={!canEdit}
                  onClick={() => {
                    if (locked) {
                      toast.show(`سبک «${t.nameFa}» ویژهٔ پلن حرفه‌ای است.`, 'info', { label: 'ارتقای پلن', href: '/billing' });
                      return;
                    }
                    if (!selected) apply(withCaptions(doc, { styleId: t.id }), `سبک زیرنویس: ${t.nameFa}`);
                  }}
                  className={cn(
                    'group flex w-full flex-col gap-1.5 rounded-xl border-2 p-1.5 text-start transition',
                    selected ? 'border-primary bg-brand-50 dark:bg-brand-950/40' : 'border-transparent hover:border-border',
                  )}
                >
                  <div className="relative">
                    <TemplateThumbnail meta={t} aspect="9:16" sample={sample} active={selected} className="w-full" />
                    {selected ? (
                      <span className="absolute end-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-primary text-white shadow">
                        <IconCheck size={14} />
                      </span>
                    ) : null}
                    {t.premium ? <span className="absolute start-1.5 top-1.5 rounded-full bg-accent-500 px-1.5 py-0.5 text-[10px] font-bold text-white">حرفه‌ای</span> : null}
                  </div>
                  <span className="truncate px-1 text-xs font-medium">{t.nameFa}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </PanelSection>

      <PanelSection title="جایگاه و اندازه">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-fg-muted">جایگاه</span>
          <Segmented<CaptionPosition>
            ariaLabel="جایگاه زیرنویس"
            value={cfg.position}
            disabled={!canEdit}
            onChange={(position) => apply(withCaptions(doc, { position }), 'جایگاه زیرنویس')}
            options={CAPTION_POSITIONS.map((p) => ({ value: p, label: POSITION_LABELS[p] }))}
          />
        </div>
        <label className="flex items-center gap-3 text-xs text-fg-muted">
          <span className="w-12 shrink-0">اندازه</span>
          <input
            type="range"
            min={0.6}
            max={1.8}
            step={0.05}
            value={cfg.fontScale}
            disabled={!canEdit}
            onChange={(e) => apply(withCaptions(doc, { fontScale: Number(e.target.value) }), 'اندازهٔ زیرنویس', { coalesceKey: 'caption-size' })}
            className="flex-1 accent-[var(--primary)]"
            dir="ltr"
          />
          <span className="w-10 text-end tabular-nums">{toPersianDigits(Math.round(cfg.fontScale * 100))}٪</span>
        </label>
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-fg-muted">رنگ تأکید</span>
          <div className="flex items-center gap-1.5">
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`رنگ ${c}`}
                aria-pressed={(cfg.highlightColor ?? '').toLowerCase() === c.toLowerCase()}
                disabled={!canEdit}
                onClick={() => apply(withCaptions(doc, { highlightColor: c }), 'رنگ تأکید زیرنویس')}
                className={cn('size-7 rounded-full border border-border shadow-sm', (cfg.highlightColor ?? '').toLowerCase() === c.toLowerCase() && 'ring-2 ring-primary ring-offset-2 ring-offset-surface')}
                style={{ background: c }}
              />
            ))}
            <input
              type="color"
              aria-label="رنگ دلخواه"
              value={cfg.highlightColor ?? '#FFD400'}
              disabled={!canEdit}
              onChange={(e) => apply(withCaptions(doc, { highlightColor: e.target.value }), 'رنگ تأکید زیرنویس', { coalesceKey: 'caption-color' })}
              className="size-7 cursor-pointer rounded-full border border-border bg-transparent p-0"
            />
          </div>
        </div>
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="captions-enabled" className="text-xs text-fg-muted">
            نمایش زیرنویس روی ویدیو
          </label>
          <Switch id="captions-enabled" checked={cfg.enabled} disabled={!canEdit || !hasCaptions} onChange={(enabled) => apply(withCaptions(doc, { enabled }), enabled ? 'نمایش زیرنویس' : 'پنهان‌کردن زیرنویس')} label="نمایش زیرنویس" />
        </div>
      </PanelSection>
    </div>
  );
}
