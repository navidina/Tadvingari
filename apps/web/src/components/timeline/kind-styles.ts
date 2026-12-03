import type { ClipKind } from '@tadvingari/shared';

/** Colour coding per clip kind (works in light and dark themes: saturated fills, white text). */
export const CLIP_KIND_CLASSES: Record<ClipKind, { fill: string; edge: string; chip: string }> = {
  video: { fill: 'bg-brand-600', edge: 'border-brand-300/70', chip: 'bg-brand-600' },
  image: { fill: 'bg-sky-600', edge: 'border-sky-300/70', chip: 'bg-sky-600' },
  audio: { fill: 'bg-emerald-600', edge: 'border-emerald-300/70', chip: 'bg-emerald-600' },
  text: { fill: 'bg-accent-600', edge: 'border-accent-300/70', chip: 'bg-accent-600' },
  motion: { fill: 'bg-rose-600', edge: 'border-rose-300/70', chip: 'bg-rose-600' },
};
