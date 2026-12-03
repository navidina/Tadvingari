/*
 * Client-side Persian search over the template catalogue: normalizes Arabic/Persian letter
 * variants, ZWNJ and digits so «نوروزي», «نوروز» and «نو روز» match the same items.
 */
import { toEnglishDigits } from '@tadvingari/shared';

export function normalizeFa(input: string): string {
  return toEnglishDigits(input)
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ً-ْٰ]/g, '')
    .replace(/[‌‍\s]+/g, '');
}

export interface Searchable {
  nameFa: string;
  descriptionFa: string;
  tags: string[];
}

/** True when every word of `query` occurs in the item's name, description or tags. */
export function matchesTemplate(item: Searchable, query: string): boolean {
  const words = query.split(/\s+/).map(normalizeFa).filter(Boolean);
  if (!words.length) return true;
  const hay = normalizeFa([item.nameFa, item.descriptionFa, ...item.tags].join(' '));
  return words.every((w) => hay.includes(w));
}
