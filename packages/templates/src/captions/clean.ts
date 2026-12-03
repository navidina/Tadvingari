import { px } from '../lib/css';
import { softShadow } from '../lib/effects';
import { defineCaptionStyle } from '../lib/captions';

/** Clean modern: medium weight, soft shadow, words rise softly out of a blur as they are spoken. */
export const cleanCaption = defineCaptionStyle({
  id: 'caption.clean',
  nameFa: 'ساده و مدرن',
  descriptionFa: 'متن سفید با سایهٔ نرم؛ کلمه‌ها آرام از حالت محو بالا می‌آیند. شیک و کم‌حاشیه برای برندها و ولاگ.',
  tags: ['ساده', 'مدرن', 'مینیمال', 'ولاگ', 'برند'],
  category: 'business',
  defaults: { textColor: '#FFFFFF', highlightColor: '#B9F3FF', maxWords: 6 },
  layout: { maxLines: 2, charWidthEm: 0.53, sizeFactor: 0.95, weight: 600, lineHeight: 1.45, widthFactor: 0.9, wordExtraEm: 0.06 },
  css: ({ scope, fontPx }) => `
${scope.s('g')}{opacity:1;}
${scope.s('w')}{margin:0 ${px(fontPx * 0.03)};opacity:0;text-shadow:${softShadow(fontPx, 0.65)}, 0 0 ${px(fontPx * 0.4)} rgba(0, 0, 0, 0.25);}`,
  vars: ({ textColor, highlight }) => ({ text: textColor, hl: highlight }),
  script: () => `
function groupIn(el, t0, t1, ws) {}
function wordOn(w, ts, te, tn, i, el, t1) {
  var d = Math.max(0.01, Math.min(0.38, t1 - ts));
  tl.fromTo(w, { opacity: 0, yPercent: 40, filter: "blur(8px)", color: V.hl },
    { opacity: 1, yPercent: 0, filter: "blur(0px)", duration: d, ease: "power3.out", immediateRender: false }, ts);
  var s = ts + Math.min(d, Math.max(0, tn - ts)) * 0.5;
  tl.to(w, { color: V.text, duration: Math.max(0.01, Math.min(0.3, t1 - s)) }, s);
}
function groupOut(el, t0, t1, ws) {
  var d = inDur(t0, t1, 0.16);
  tl.to(ws, { opacity: 0, yPercent: -20, filter: "blur(6px)", duration: d, ease: "power2.in" }, t1 - d);
}`,
});
