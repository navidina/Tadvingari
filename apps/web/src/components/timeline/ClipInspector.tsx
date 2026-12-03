'use client';

import { useCallback, useMemo, useState } from 'react';
import {
  FONT_FAMILIES,
  TEXT_ALIGNS,
  TRANSITION_LABELS_FA,
  TRANSITION_TYPES,
  toPersianDigits,
  type Clip,
  type MotionParamValue,
  type ParamDef,
  type ProjectDoc,
  type TemplateMeta,
  type TextAlign,
  type TextStyle,
  type Transform,
  type TransitionType,
} from '@tadvingari/shared';
import { TEXT_ANIMATION_IDS, TEXT_ANIMATION_LABELS_FA } from '@tadvingari/composer';
import { cn } from '@/lib/cn';
import {
  CLIP_KIND_LABELS_FA,
  findClip,
  formatSeconds,
  OP_LABELS_FA,
  setClipAudio,
  setClipSpeed,
  setClipTiming,
  setTransition,
  SPEED_MAX,
  SPEED_MIN,
  trackDisplayName,
  TRANSITION_MAX,
  updateClipProps,
  VOLUME_MAX,
  type ClipPropsPatch,
  type TimelineAsset,
  type TimelineContext,
  type TimelineResult,
} from '@/lib/timeline';
import { CheckboxField, ColorField, formatLocalizedNumber, NumberField, Section, SelectField, SliderField } from './fields';
import { CLIP_KIND_CLASSES } from './kind-styles';
import type { TimelineChangeHandler } from './Timeline';

export interface ClipInspectorProps {
  doc: ProjectDoc;
  selection: readonly string[];
  onChange: TimelineChangeHandler;
  assets?: readonly TimelineAsset[];
  templates?: readonly TemplateMeta[];
  readOnly?: boolean;
  onError?: (messageFa: string) => void;
  className?: string;
}

const SPEED_PRESETS = [0.5, 1, 1.5, 2] as const;
const FONT_WEIGHTS = [
  { value: '300', label: 'نازک' },
  { value: '400', label: 'معمولی' },
  { value: '500', label: 'متوسط' },
  { value: '700', label: 'ضخیم' },
  { value: '900', label: 'خیلی ضخیم' },
] as const;
const ALIGN_LABELS: Record<TextAlign, string> = { right: 'راست', center: 'وسط', left: 'چپ' };
const percent = (v: number) => `${formatLocalizedNumber(v * 100, 0)}٪`;

/** Inspector for the selected clip(s): timings, speed, transitions, audio, transform, text style, template params. */
export function ClipInspector({ doc, selection, onChange, assets, templates, readOnly = false, onError, className }: ClipInspectorProps) {
  const [error, setError] = useState<string | null>(null);
  const ctx = useMemo<TimelineContext>(() => {
    const map = new Map((assets ?? []).map((a) => [a.id, a]));
    return { mediaDuration: (id) => map.get(id)?.duration ?? null };
  }, [assets]);

  const apply = useCallback(
    (result: TimelineResult, label: string, coalesceKey?: string) => {
      if (!result.ok) {
        if (result.error.code !== 'NOTHING_TO_DO') {
          setError(result.error.messageFa);
          onError?.(result.error.messageFa);
        }
        return;
      }
      setError(null);
      onChange(result.doc, label, coalesceKey ? { coalesceKey } : undefined);
    },
    [onChange, onError],
  );

  const loc = selection.length === 1 ? findClip(doc, selection[0]!) : null;

  return (
    <aside dir="rtl" aria-label="ویژگی‌های کلیپ" data-testid="clip-inspector" className={cn('flex min-h-0 flex-col overflow-y-auto bg-surface', className)}>
      {selection.length === 0 ? (
        <EmptyState text="کلیپی انتخاب نشده است. روی یک کلیپ در تایم‌لاین کلیک کنید تا ویژگی‌هایش را اینجا ببینید." />
      ) : selection.length > 1 ? (
        <EmptyState text={`${toPersianDigits(selection.length)} کلیپ انتخاب شده است. برای جابه‌جایی گروهی بکشید یا از نوار ابزار برای حذف و تکثیر استفاده کنید.`} />
      ) : !loc ? (
        <EmptyState text="کلیپ انتخاب‌شده پیدا نشد." />
      ) : (
        <ClipForm
          key={loc.clip.id}
          doc={doc}
          clip={loc.clip}
          trackName={trackDisplayName(doc, loc.track)}
          locked={readOnly || Boolean(loc.track.locked)}
          assets={assets}
          templates={templates}
          ctx={ctx}
          apply={apply}
        />
      )}
      {error ? (
        <p role="alert" className="mx-4 mb-4 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </p>
      ) : null}
    </aside>
  );
}

function EmptyState({ text }: { text: string }) {
  return <p className="p-5 text-sm leading-7 text-fg-muted">{text}</p>;
}

interface ClipFormProps {
  doc: ProjectDoc;
  clip: Clip;
  trackName: string;
  locked: boolean;
  assets: readonly TimelineAsset[] | undefined;
  templates: readonly TemplateMeta[] | undefined;
  ctx: TimelineContext;
  apply: (result: TimelineResult, label: string, coalesceKey?: string) => void;
}

function ClipForm({ doc, clip, trackName, locked, assets, templates, ctx, apply }: ClipFormProps) {
  const id = clip.id;
  const props = (patch: ClipPropsPatch, field: string) => apply(updateClipProps(doc, id, patch), OP_LABELS_FA.props, `${id}:${field}`);
  const asset = clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'audio' ? assets?.find((a) => a.id === clip.assetId) : undefined;
  const meta = clip.kind === 'motion' ? templates?.find((t) => t.id === clip.templateId) : undefined;
  const title =
    clip.kind === 'text' ? clip.text || CLIP_KIND_LABELS_FA.text : clip.kind === 'motion' ? (meta?.nameFa ?? clip.templateId) : (asset?.nameFa ?? CLIP_KIND_LABELS_FA[clip.kind]);

  return (
    <div className="flex flex-col gap-4 p-4">
      <header className="flex items-start gap-3">
        <span className={cn('mt-0.5 rounded-md px-2 py-0.5 text-xs font-bold text-white', CLIP_KIND_CLASSES[clip.kind].chip)}>{CLIP_KIND_LABELS_FA[clip.kind]}</span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-bold" data-testid="inspector-title">
            {title}
          </h2>
          <p className="text-xs text-fg-muted">{trackName}</p>
        </div>
      </header>
      {locked ? <p className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">این لایه قفل است؛ برای ویرایش، قفل آن را باز کنید.</p> : null}

      <Section title="زمان‌بندی">
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            label="شروع"
            suffix="ثانیه"
            value={clip.start}
            min={0}
            step={0.1}
            decimals={3}
            disabled={locked}
            testId="inspector-start"
            onCommit={(v) => apply(setClipTiming(doc, { clipId: id, start: v, collision: 'push' }, ctx), OP_LABELS_FA.timing)}
          />
          <NumberField
            label="مدت"
            suffix="ثانیه"
            value={clip.duration}
            min={0.1}
            step={0.1}
            decimals={3}
            disabled={locked}
            testId="inspector-duration"
            onCommit={(v) => apply(setClipTiming(doc, { clipId: id, duration: v }, ctx), OP_LABELS_FA.timing)}
          />
        </div>
        {clip.kind === 'video' || clip.kind === 'audio' ? (
          <>
            <div className="flex flex-col gap-2">
              <NumberField
                label="سرعت"
                suffix="×"
                value={clip.speed}
                min={SPEED_MIN}
                max={SPEED_MAX}
                step={0.25}
                disabled={locked}
                testId="inspector-speed"
                onCommit={(v) => apply(setClipSpeed(doc, { clipId: id, speed: v }), OP_LABELS_FA.speed)}
              />
              <div className="flex gap-1.5" role="group" aria-label="سرعت‌های آماده">
                {SPEED_PRESETS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={locked}
                    aria-pressed={clip.speed === s}
                    onClick={() => apply(setClipSpeed(doc, { clipId: id, speed: s }), OP_LABELS_FA.speed)}
                    className={cn(
                      'flex-1 rounded-md border px-2 py-1 text-xs font-medium tabular-nums disabled:opacity-50',
                      clip.speed === s ? 'border-primary bg-primary text-primary-fg' : 'border-border hover:bg-surface-muted',
                    )}
                  >
                    {formatLocalizedNumber(s)}×
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-fg-muted">
              از ثانیهٔ {formatLocalizedNumber(clip.mediaStart)} فایل اصلی
              {asset?.duration ? ` (طول فایل ${formatSeconds(asset.duration)})` : ''}
            </p>
          </>
        ) : null}
      </Section>

      <Section title="ترنزیشن">
        {(['in', 'out'] as const).map((edge) => {
          const t = edge === 'in' ? clip.transitionIn : clip.transitionOut;
          const type: TransitionType = t?.type ?? 'none';
          const label = edge === 'in' ? 'ورود' : 'خروج';
          return (
            <div key={edge} className="grid grid-cols-[1fr_7rem] items-end gap-3">
              <SelectField
                label={label}
                value={type}
                disabled={locked}
                testId={`inspector-transition-${edge}`}
                options={TRANSITION_TYPES.map((v) => ({ value: v, label: TRANSITION_LABELS_FA[v] }))}
                onChange={(v) =>
                  apply(
                    setTransition(doc, { clipId: id, edge, transition: v === 'none' ? null : { type: v, duration: t?.duration ?? Math.min(0.5, clip.duration / 2) } }),
                    OP_LABELS_FA.transition,
                  )
                }
              />
              <NumberField
                label="مدت"
                suffix="ث"
                value={t?.duration ?? 0}
                min={0}
                max={TRANSITION_MAX}
                step={0.1}
                disabled={locked || type === 'none'}
                onCommit={(v) => apply(setTransition(doc, { clipId: id, edge, transition: { type, duration: v } }), OP_LABELS_FA.transition, `${id}:t-${edge}`)}
              />
            </div>
          );
        })}
      </Section>

      {clip.kind === 'video' || clip.kind === 'audio' ? (
        <Section title="صدا">
          <SliderField
            label="بلندی صدا"
            value={clip.volume}
            min={0}
            max={VOLUME_MAX}
            step={0.05}
            format={percent}
            disabled={locked}
            testId="inspector-volume"
            onChange={(v) => apply(setClipAudio(doc, { clipId: id, volume: v }), OP_LABELS_FA.audio, `${id}:volume`)}
          />
          {clip.kind === 'audio' ? (
            <div className="grid grid-cols-2 gap-3">
              <NumberField label="محو ورود" suffix="ثانیه" value={clip.fadeIn} min={0} step={0.1} disabled={locked} testId="inspector-fade-in" onCommit={(v) => apply(setClipAudio(doc, { clipId: id, fadeIn: v }), OP_LABELS_FA.audio)} />
              <NumberField label="محو خروج" suffix="ثانیه" value={clip.fadeOut} min={0} step={0.1} disabled={locked} testId="inspector-fade-out" onCommit={(v) => apply(setClipAudio(doc, { clipId: id, fadeOut: v }), OP_LABELS_FA.audio)} />
            </div>
          ) : null}
        </Section>
      ) : null}

      {clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'text' ? (
        <TransformSection transform={clip.transform} disabled={locked} onPatch={(t, field) => props({ transform: t }, `transform-${field}`)} />
      ) : null}

      {clip.kind === 'video' || clip.kind === 'image' ? (
        <Section title="نمایش">
          <SelectField
            label="جای‌گیری در قاب"
            value={clip.fit}
            disabled={locked}
            options={[
              { value: 'cover', label: 'پر کردن قاب' },
              { value: 'contain', label: 'نمایش کامل' },
            ]}
            onChange={(v) => props({ fit: v }, 'fit')}
          />
          {clip.kind === 'image' ? <CheckboxField label="حرکت آرام دوربین (کن برنز)" checked={Boolean(clip.kenBurns)} disabled={locked} onChange={(v) => props({ kenBurns: v }, 'kenburns')} /> : null}
        </Section>
      ) : null}

      {clip.kind === 'text' ? (
        <TextSection
          text={clip.text}
          style={clip.style}
          animation={clip.animation}
          disabled={locked}
          onText={(v) => props({ text: v }, 'text')}
          onStyle={(s, field) => props({ style: s }, `style-${field}`)}
          onAnimation={(v) => props({ animation: v }, 'animation')}
        />
      ) : null}

      {clip.kind === 'motion' ? (
        <TemplateParamsSection
          meta={meta}
          params={clip.params}
          assets={assets}
          disabled={locked}
          onParam={(key, value) => props({ params: { [key]: value } }, `param-${key}`)}
        />
      ) : null}
    </div>
  );
}

function TransformSection({ transform, disabled, onPatch }: { transform: Transform; disabled: boolean; onPatch: (t: Partial<Transform>, field: string) => void }) {
  return (
    <Section title="چیدمان">
      <div className="grid grid-cols-2 gap-3">
        <NumberField label="افقی (X)" suffix="٪" value={transform.x} step={1} decimals={1} disabled={disabled} testId="inspector-x" onCommit={(v) => onPatch({ x: v }, 'x')} />
        <NumberField label="عمودی (Y)" suffix="٪" value={transform.y} step={1} decimals={1} disabled={disabled} testId="inspector-y" onCommit={(v) => onPatch({ y: v }, 'y')} />
      </div>
      <SliderField label="اندازه" value={transform.scale} min={0.1} max={4} step={0.01} format={percent} disabled={disabled} testId="inspector-scale" onChange={(v) => onPatch({ scale: v }, 'scale')} />
      <SliderField
        label="چرخش"
        value={transform.rotation}
        min={-180}
        max={180}
        step={1}
        format={(v) => `${formatLocalizedNumber(v, 0)}°`}
        disabled={disabled}
        testId="inspector-rotation"
        onChange={(v) => onPatch({ rotation: v }, 'rotation')}
      />
      <SliderField label="شفافیت" value={transform.opacity} min={0} max={1} step={0.01} format={percent} disabled={disabled} testId="inspector-opacity" onChange={(v) => onPatch({ opacity: v }, 'opacity')} />
    </Section>
  );
}

function TextSection({
  text,
  style,
  animation,
  disabled,
  onText,
  onStyle,
  onAnimation,
}: {
  text: string;
  style: TextStyle;
  animation: string;
  disabled: boolean;
  onText: (v: string) => void;
  onStyle: (s: Partial<TextStyle>, field: string) => void;
  onAnimation: (v: string) => void;
}) {
  const animations: { value: string; label: string }[] = TEXT_ANIMATION_IDS.map((v) => ({ value: v, label: TEXT_ANIMATION_LABELS_FA[v] }));
  if (!animations.some((a) => a.value === animation)) animations.push({ value: animation, label: animation });
  const fonts: { value: string; label: string }[] = FONT_FAMILIES.map((f) => ({ value: f, label: f }));
  if (!fonts.some((f) => f.value === style.fontFamily)) fonts.push({ value: style.fontFamily, label: style.fontFamily });
  return (
    <Section title="متن">
      <label className="flex flex-col gap-1">
        <span className="text-xs text-fg-muted">نوشته</span>
        <textarea
          dir="auto"
          rows={3}
          value={text}
          disabled={disabled}
          data-testid="inspector-text"
          onChange={(e) => onText(e.target.value)}
          className="resize-y rounded-lg border border-border bg-surface px-2.5 py-2 text-sm leading-6 outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <SelectField label="قلم" value={style.fontFamily} options={fonts} disabled={disabled} onChange={(v) => onStyle({ fontFamily: v }, 'font')} />
        <NumberField label="اندازهٔ قلم" suffix="px" value={style.fontSize} min={4} max={600} step={1} decimals={0} disabled={disabled} testId="inspector-font-size" onCommit={(v) => onStyle({ fontSize: v }, 'size')} />
        <SelectField
          label="ضخامت"
          value={String(style.fontWeight)}
          options={FONT_WEIGHTS.some((w) => w.value === String(style.fontWeight)) ? FONT_WEIGHTS : [...FONT_WEIGHTS, { value: String(style.fontWeight), label: toPersianDigits(style.fontWeight) }]}
          disabled={disabled}
          onChange={(v) => onStyle({ fontWeight: Number(v) }, 'weight')}
        />
        <ColorField label="رنگ" value={style.color} disabled={disabled} testId="inspector-color" onChange={(v) => onStyle({ color: v }, 'color')} />
      </div>
      <div className="grid grid-cols-2 items-end gap-3">
        <CheckboxField label="پس‌زمینه" checked={Boolean(style.background)} disabled={disabled} onChange={(v) => onStyle({ background: v ? '#000000' : null }, 'bg-toggle')} />
        {style.background ? <ColorField label="رنگ پس‌زمینه" value={style.background} disabled={disabled} onChange={(v) => onStyle({ background: v }, 'bg')} /> : <span />}
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-xs text-fg-muted">چینش</span>
        <div className="flex gap-1.5" role="group" aria-label="چینش متن">
          {TEXT_ALIGNS.map((a) => (
            <button
              key={a}
              type="button"
              disabled={disabled}
              aria-pressed={style.align === a}
              onClick={() => onStyle({ align: a }, 'align')}
              className={cn(
                'flex-1 rounded-md border px-2 py-1 text-xs font-medium disabled:opacity-50',
                style.align === a ? 'border-primary bg-primary text-primary-fg' : 'border-border hover:bg-surface-muted',
              )}
            >
              {ALIGN_LABELS[a]}
            </button>
          ))}
        </div>
      </div>
      <SelectField label="انیمیشن" value={animation} options={animations} disabled={disabled} testId="inspector-animation" onChange={onAnimation} />
    </Section>
  );
}

function TemplateParamsSection({
  meta,
  params,
  assets,
  disabled,
  onParam,
}: {
  meta: TemplateMeta | undefined;
  params: Record<string, MotionParamValue>;
  assets: readonly TimelineAsset[] | undefined;
  disabled: boolean;
  onParam: (key: string, value: MotionParamValue) => void;
}) {
  const defs: ParamDef[] =
    meta?.params ??
    Object.entries(params).map(([key, v]): ParamDef =>
      typeof v === 'number'
        ? { key, labelFa: key, type: 'number', default: v }
        : typeof v === 'boolean'
          ? { key, labelFa: key, type: 'boolean', default: v }
          : { key, labelFa: key, type: 'text', default: v },
    );
  if (defs.length === 0) return null;
  return (
    <Section title={meta ? `تنظیمات قالب «${meta.nameFa}»` : 'تنظیمات قالب'}>
      {defs.map((def) => (
        <ParamField key={def.key} def={def} value={params[def.key] ?? def.default} assets={assets} disabled={disabled} onChange={(v) => onParam(def.key, v)} />
      ))}
    </Section>
  );
}

function ParamField({ def, value, assets, disabled, onChange }: { def: ParamDef; value: MotionParamValue; assets: readonly TimelineAsset[] | undefined; disabled: boolean; onChange: (v: MotionParamValue) => void }) {
  switch (def.type) {
    case 'text':
    case 'textarea':
      return (
        <label className="flex flex-col gap-1">
          <span className="text-xs text-fg-muted">{def.labelFa}</span>
          {def.type === 'textarea' ? (
            <textarea
              dir="auto"
              rows={2}
              value={String(value)}
              maxLength={def.maxLength}
              placeholder={def.placeholderFa}
              disabled={disabled}
              data-testid={`param-${def.key}`}
              onChange={(e) => onChange(e.target.value)}
              className="resize-y rounded-lg border border-border bg-surface px-2.5 py-2 text-sm outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
            />
          ) : (
            <input
              type="text"
              dir="auto"
              value={String(value)}
              maxLength={def.maxLength}
              placeholder={def.placeholderFa}
              disabled={disabled}
              data-testid={`param-${def.key}`}
              onChange={(e) => onChange(e.target.value)}
              className="h-8 rounded-lg border border-border bg-surface px-2.5 text-sm outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
            />
          )}
          {def.helpFa ? <span className="text-[11px] text-fg-muted">{def.helpFa}</span> : null}
        </label>
      );
    case 'number': {
      const fieldProps: Parameters<typeof NumberField>[0] = {
        label: def.labelFa,
        value: typeof value === 'number' ? value : Number(value) || 0,
        step: def.step ?? 1,
        disabled,
        testId: `param-${def.key}`,
        onCommit: onChange,
      };
      if (def.min !== undefined) fieldProps.min = def.min;
      if (def.max !== undefined) fieldProps.max = def.max;
      if (def.unit) fieldProps.suffix = def.unit;
      return <NumberField {...fieldProps} />;
    }
    case 'color':
      return <ColorField label={def.labelFa} value={String(value)} disabled={disabled} testId={`param-${def.key}`} onChange={onChange} />;
    case 'boolean':
      return <CheckboxField label={def.labelFa} checked={Boolean(value)} disabled={disabled} testId={`param-${def.key}`} onChange={onChange} />;
    case 'select':
      return <SelectField label={def.labelFa} value={String(value)} options={def.options.map((o) => ({ value: o.value, label: o.labelFa }))} disabled={disabled} testId={`param-${def.key}`} onChange={onChange} />;
    case 'font': {
      const fonts: { value: string; label: string }[] = FONT_FAMILIES.map((f) => ({ value: f, label: f }));
      if (!fonts.some((f) => f.value === String(value))) fonts.push({ value: String(value), label: String(value) });
      return <SelectField label={def.labelFa} value={String(value)} options={fonts} disabled={disabled} testId={`param-${def.key}`} onChange={onChange} />;
    }
    case 'image': {
      const images = (assets ?? []).filter((a) => a.kind === 'image');
      const options = [{ value: '', label: 'بدون تصویر' }, ...images.map((a) => ({ value: a.id, label: a.nameFa }))];
      if (value && !options.some((o) => o.value === String(value))) options.push({ value: String(value), label: String(value) });
      return <SelectField label={def.labelFa} value={String(value)} options={options} disabled={disabled} testId={`param-${def.key}`} onChange={onChange} />;
    }
  }
}
