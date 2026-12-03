'use client';

/*
 * Form generated from a template's params schema (`TemplateMeta.params`): text, textarea, number,
 * color, boolean, select, font and image (asset from the library). Numbers accept Persian digits.
 */
import { FONT_FAMILIES, toEnglishDigits, toPersianDigits, type MotionParamValue, type ParamDef } from '@tadvingari/shared';
import type { AssetDto } from '@tadvingari/shared';
import { cn } from '@/lib/cn';
import { inputClass, Switch } from './ui';

export interface TemplateParamsFormProps {
  params: readonly ParamDef[];
  values: Record<string, MotionParamValue>;
  onChange(key: string, value: MotionParamValue, opts?: { coalesce?: boolean }): void;
  images?: readonly AssetDto[];
  disabled?: boolean;
  idPrefix?: string;
}

export function TemplateParamsForm({ params, values, onChange, images = [], disabled, idPrefix = 'p' }: TemplateParamsFormProps) {
  return (
    <div className="flex flex-col gap-3" data-testid="template-params-form">
      {params.map((p) => {
        const id = `${idPrefix}-${p.key}`;
        const v = values[p.key] ?? p.default;
        return (
          <div key={p.key} className={cn('flex gap-2', p.type === 'boolean' || p.type === 'color' ? 'items-center justify-between' : 'flex-col')}>
            <label htmlFor={id} className="text-xs font-medium text-fg-muted">
              {p.labelFa}
              {p.required ? <span className="text-danger"> *</span> : null}
            </label>
            <Field param={p} id={id} value={v} onChange={(val, o) => onChange(p.key, val, o)} images={images} disabled={disabled} />
            {p.helpFa ? <p className="text-[11px] leading-5 text-fg-muted">{p.helpFa}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

function Field({ param: p, id, value, onChange, images, disabled }: { param: ParamDef; id: string; value: MotionParamValue; onChange(v: MotionParamValue, o?: { coalesce?: boolean }): void; images: readonly AssetDto[]; disabled?: boolean }) {
  switch (p.type) {
    case 'text':
      return <input id={id} className={inputClass} value={String(value)} maxLength={p.maxLength} placeholder={p.placeholderFa} disabled={disabled} onChange={(e) => onChange(e.target.value, { coalesce: true })} />;
    case 'textarea':
      return <textarea id={id} className={cn(inputClass, 'h-auto min-h-20 py-2 leading-7')} value={String(value)} maxLength={p.maxLength} placeholder={p.placeholderFa} disabled={disabled} onChange={(e) => onChange(e.target.value, { coalesce: true })} />;
    case 'number': {
      const num = typeof value === 'number' ? value : Number(toEnglishDigits(String(value))) || 0;
      const ranged = p.min !== undefined && p.max !== undefined;
      return (
        <div className="flex items-center gap-2">
          {ranged ? (
            <input type="range" min={p.min} max={p.max} step={p.step ?? 1} value={num} disabled={disabled} onChange={(e) => onChange(Number(e.target.value), { coalesce: true })} className="flex-1 accent-[var(--primary)]" dir="ltr" aria-hidden="true" tabIndex={-1} />
          ) : null}
          <input
            id={id}
            inputMode="decimal"
            className={cn(inputClass, ranged ? 'w-24' : '')}
            value={toPersianDigits(num)}
            disabled={disabled}
            onChange={(e) => {
              const n = Number(toEnglishDigits(e.target.value).replace(/[^\d.-]/g, ''));
              if (!Number.isFinite(n)) return;
              const clamped = Math.min(p.max ?? Number.POSITIVE_INFINITY, Math.max(p.min ?? Number.NEGATIVE_INFINITY, n));
              onChange(clamped, { coalesce: true });
            }}
          />
          {p.unit ? <span className="text-xs text-fg-muted">{p.unit}</span> : null}
        </div>
      );
    }
    case 'color':
      return <input id={id} type="color" className="h-9 w-14 cursor-pointer rounded-lg border border-border bg-transparent p-0.5" value={String(value || '#ffffff')} disabled={disabled} onChange={(e) => onChange(e.target.value, { coalesce: true })} />;
    case 'boolean':
      return <Switch id={id} checked={Boolean(value)} onChange={(b) => onChange(b)} label={p.labelFa} disabled={disabled} />;
    case 'select':
      return (
        <select id={id} className={inputClass} value={String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          {p.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.labelFa}
            </option>
          ))}
        </select>
      );
    case 'font':
      return (
        <select id={id} className={inputClass} value={String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          {p.default === '' || !(FONT_FAMILIES as readonly string[]).includes(String(value)) ? <option value="">فونت پیش‌فرض پروژه</option> : null}
          {FONT_FAMILIES.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f === 'Vazirmatn' ? 'وزیرمتن' : f === 'Shabnam' ? 'شبنم' : f === 'Sahel' ? 'ساحل' : 'صمیم'}
            </option>
          ))}
        </select>
      );
    case 'image':
      return (
        <select id={id} className={inputClass} value={String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">بدون تصویر</option>
          {images.map((a) => (
            <option key={a.id} value={a.id}>
              {a.filename}
            </option>
          ))}
        </select>
      );
  }
}
