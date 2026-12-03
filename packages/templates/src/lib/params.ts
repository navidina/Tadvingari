import {
  normalizePersian,
  type BooleanParamDef,
  type ColorParamDef,
  type FontParamDef,
  type AssetParamDef,
  type MotionParamValue,
  type NumberParamDef,
  type ParamDef,
  type SelectParamDef,
  type TextParamDef,
} from '@tadvingari/shared';
import { clamp, safeColor } from './css';

/* ------------------------------------------------------------------ param definition builders */

type Extra<T> = Omit<T, 'key' | 'labelFa' | 'type' | 'default'>;

export const param = {
  text(key: string, labelFa: string, def: string, extra: Extra<TextParamDef> = {}): TextParamDef {
    return { key, labelFa, type: 'text', default: def, maxLength: 120, ...extra };
  },
  textarea(key: string, labelFa: string, def: string, extra: Extra<TextParamDef> = {}): TextParamDef {
    return { key, labelFa, type: 'textarea', default: def, maxLength: 400, ...extra };
  },
  color(key: string, labelFa: string, def: string, extra: Extra<ColorParamDef> = {}): ColorParamDef {
    return { key, labelFa, type: 'color', default: def, ...extra };
  },
  number(key: string, labelFa: string, def: number, extra: Extra<NumberParamDef> = {}): NumberParamDef {
    return { key, labelFa, type: 'number', default: def, ...extra };
  },
  boolean(key: string, labelFa: string, def: boolean, extra: Extra<BooleanParamDef> = {}): BooleanParamDef {
    return { key, labelFa, type: 'boolean', default: def, ...extra };
  },
  select(
    key: string,
    labelFa: string,
    def: string,
    options: SelectParamDef['options'],
    extra: Omit<Extra<SelectParamDef>, 'options'> = {},
  ): SelectParamDef {
    if (!options.some((o) => o.value === def)) throw new Error(`select ${key}: default not among options`);
    return { key, labelFa, type: 'select', default: def, options, ...extra };
  },
  /** Empty default = use the project/brand font. */
  font(key = 'font', labelFa = 'فونت', def = ''): FontParamDef {
    return { key, labelFa, type: 'font', default: def, helpFa: 'خالی = فونت پیش‌فرض پروژه (وزیرمتن یا فونت کیت برند)' };
  },
  image(key: string, labelFa: string, extra: Extra<AssetParamDef> = {}): AssetParamDef {
    return { key, labelFa, type: 'image', default: '', ...extra };
  },
};

export const POSITION_OPTIONS: SelectParamDef['options'] = [
  { value: 'top', labelFa: 'بالا' },
  { value: 'center', labelFa: 'وسط' },
  { value: 'bottom', labelFa: 'پایین' },
];

/* ------------------------------------------------------------------ typed param reader */

/**
 * Reads resolved params with the template's declared defaults as fallback, coercing and clamping
 * values so a malformed clip can never produce broken output.
 */
export class ParamReader {
  private readonly defs = new Map<string, ParamDef>();

  constructor(
    defs: readonly ParamDef[],
    private readonly values: Record<string, MotionParamValue> = {},
  ) {
    for (const d of defs) this.defs.set(d.key, d);
  }

  private def<T extends ParamDef['type']>(key: string, ...types: T[]): Extract<ParamDef, { type: T }> {
    const d = this.defs.get(key);
    if (!d || !(types as string[]).includes(d.type)) throw new Error(`param ${key} is not declared as ${types.join('|')}`);
    return d as Extract<ParamDef, { type: T }>;
  }

  private raw(key: string): MotionParamValue | undefined {
    return Object.prototype.hasOwnProperty.call(this.values, key) ? this.values[key] : undefined;
  }

  /** Text param, Persian-normalized (ZWNJ kept), trimmed, length-limited. Keeps line breaks. */
  text(key: string): string {
    const d = this.def(key, 'text', 'textarea');
    const v = this.raw(key);
    let s = typeof v === 'string' ? v : typeof v === 'number' ? String(v) : d.default;
    s = s
      .split(/\r?\n/)
      .map((line) => normalizePersian(line))
      .join('\n')
      .trim();
    if (d.maxLength) s = [...s].slice(0, d.maxLength).join('').trim();
    return s;
  }

  /** Non-empty lines of a textarea param. */
  lines(key: string, max = 10): string[] {
    return this.text(key)
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, max);
  }

  number(key: string): number {
    const d = this.def(key, 'number');
    const v = this.raw(key);
    let n = typeof v === 'number' ? v : typeof v === 'string' ? Number(toAsciiDigits(v)) : NaN;
    if (!Number.isFinite(n)) n = d.default;
    return clamp(n, d.min ?? -Infinity, d.max ?? Infinity);
  }

  int(key: string): number {
    return Math.round(this.number(key));
  }

  boolean(key: string): boolean {
    const d = this.def(key, 'boolean');
    const v = this.raw(key);
    if (typeof v === 'boolean') return v;
    if (v === 'true' || v === 1) return true;
    if (v === 'false' || v === 0) return false;
    return d.default;
  }

  color(key: string): string {
    const d = this.def(key, 'color');
    return safeColor(this.raw(key), d.default);
  }

  select<T extends string = string>(key: string): T {
    const d = this.def(key, 'select');
    const v = this.raw(key);
    return (typeof v === 'string' && d.options.some((o) => o.value === v) ? v : d.default) as T;
  }

  /** Raw font family param ('' = project default); sanitized later by `resolveFontFamily`. */
  font(key = 'font'): string {
    const d = this.def(key, 'font');
    const v = this.raw(key);
    return typeof v === 'string' ? v : d.default;
  }

  /** Asset id of an image param ('' = none). */
  image(key: string): string {
    const d = this.def(key, 'image');
    const v = this.raw(key);
    return typeof v === 'string' ? v.trim() : d.default;
  }
}

function toAsciiDigits(s: string): string {
  return s
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[٬,\s]/g, '')
    .replace('٫', '.');
}
