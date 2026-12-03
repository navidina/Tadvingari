import type {
  BooleanParamDef,
  ColorParamDef,
  AssetParamDef,
  NumberParamDef,
  SelectParamDef,
  TextParamDef,
} from '@tadvingari/shared';

/** Concise builders for template param definitions (Persian labels). */

export function text(key: string, labelFa: string, def: string, maxLength = 60, extra: Partial<TextParamDef> = {}): TextParamDef {
  return { key, labelFa, type: 'text', default: def, maxLength, ...extra };
}

export function textarea(key: string, labelFa: string, def: string, maxLength = 160, extra: Partial<TextParamDef> = {}): TextParamDef {
  return { key, labelFa, type: 'textarea', default: def, maxLength, ...extra };
}

export function color(key: string, labelFa: string, def: string): ColorParamDef {
  return { key, labelFa, type: 'color', default: def };
}

export function num(key: string, labelFa: string, def: number, min: number, max: number, extra: Partial<NumberParamDef> = {}): NumberParamDef {
  return { key, labelFa, type: 'number', default: def, min, max, step: 1, ...extra };
}

export function bool(key: string, labelFa: string, def: boolean): BooleanParamDef {
  return { key, labelFa, type: 'boolean', default: def };
}

export function select(key: string, labelFa: string, def: string, options: [value: string, labelFa: string][]): SelectParamDef {
  return { key, labelFa, type: 'select', default: def, options: options.map(([value, l]) => ({ value, labelFa: l })) };
}

export function image(key: string, labelFa: string, helpFa?: string): AssetParamDef {
  return helpFa ? { key, labelFa, type: 'image', default: '', helpFa } : { key, labelFa, type: 'image', default: '' };
}

/** Standard logo param (falls back to the brand kit logo). */
export const logoParam = (): AssetParamDef => image('logo', 'لوگو', 'اگر خالی باشد، لوگوی کیت برند استفاده می‌شود.');

/** Standard product image param. */
export const productImageParam = (): AssetParamDef =>
  image('productImage', 'تصویر محصول', 'ترجیحاً تصویر بدون پس‌زمینه (PNG). اگر خالی باشد، طرح پیش‌فرض نمایش داده می‌شود.');

/** Price + unit pair. */
export const priceParam = (key: string, labelFa: string, def: string): TextParamDef =>
  text(key, labelFa, def, 24, { placeholderFa: 'مثلاً ۴۹۰۰۰۰' });

export const currencyParam = (): SelectParamDef =>
  select('currency', 'واحد پول', 'toman', [
    ['toman', 'تومان'],
    ['rial', 'ریال'],
    ['none', 'بدون واحد'],
  ]);

export const CURRENCY_LABEL_FA: Record<string, string> = { toman: 'تومان', rial: 'ریال', none: '' };
