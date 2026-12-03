import { num } from './style';

/** Persian product name used by the free-tier watermark (with ZWNJ). */
export const WATERMARK_TEXT = 'تدوین‌گر';

/** Element id of the watermark layer (tests and the render check look for it). */
export const WATERMARK_ELEMENT_ID = 'tv-watermark';

export interface WatermarkLayout {
  width: number;
  height: number;
  /** Timeline length the watermark spans (seconds). */
  duration: number;
  trackIndex: number;
}

/** CSS of the watermark layer. */
export function watermarkCss(l: WatermarkLayout): string {
  const unit = Math.min(l.width, l.height) / 1080;
  const font = 38 * unit;
  const margin = Math.round(Math.min(l.width, l.height) * 0.04);
  return `#${WATERMARK_ELEMENT_ID}{pointer-events:none;}
#${WATERMARK_ELEMENT_ID} .tv-wm{position:absolute;left:${margin}px;top:${margin}px;display:flex;flex-direction:row-reverse;align-items:center;gap:${num(font * 0.3, 2)}px;direction:rtl;opacity:0.7;font-family:"Vazirmatn", Tahoma, sans-serif;font-weight:800;font-size:${num(font, 2)}px;line-height:1;color:#ffffff;text-shadow:0 ${num(2 * unit, 2)}px ${num(6 * unit, 2)}px rgba(0, 0, 0, 0.55);}
#${WATERMARK_ELEMENT_ID} .tv-wm-mark{width:${num(font * 1.25, 2)}px;height:${num(font * 1.25, 2)}px;flex:none;filter:drop-shadow(0 ${num(2 * unit, 2)}px ${num(5 * unit, 2)}px rgba(0, 0, 0, 0.5));}`;
}

/**
 * Markup of the watermark layer: a timed full-frame clip on the top track holding the brand
 * mark (rounded square with a play triangle and a cut line) and the Persian name.
 */
export function watermarkHtml(l: WatermarkLayout): string {
  return `<div id="${WATERMARK_ELEMENT_ID}" class="clip" data-start="0" data-duration="${num(l.duration)}" data-track-index="${l.trackIndex}" data-tadv-watermark="true" style="z-index:${l.trackIndex + 1}">
<div class="tv-wm" dir="rtl" lang="fa"><svg class="tv-wm-mark" viewBox="0 0 48 48" aria-hidden="true"><rect x="2" y="2" width="44" height="44" rx="12" fill="#7c3aed"/><path d="M19 14.5v19l15-9.5z" fill="#ffffff"/><path d="M10 38L38 10" stroke="#f5b300" stroke-width="3.2" stroke-linecap="round"/></svg><span class="tv-wm-text">${WATERMARK_TEXT}</span></div>
</div>`;
}
