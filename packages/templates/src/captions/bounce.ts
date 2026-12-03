import { px } from '../lib/css';
import { captionStroke } from '../lib/effects';
import { defineCaptionStyle } from '../lib/captions';
import { param } from '../lib/params';

/** Bounce: the spoken word jumps up and lands with a bounce while changing colour. */
export const bounceCaption = defineCaptionStyle({
  id: 'caption.bounce',
  nameFa: 'پرشی',
  descriptionFa: 'کلمهٔ در حال گفتن به بالا می‌پرد، رنگی می‌شود و با حالت فنری فرود می‌آید؛ شاد و بازیگوش.',
  tags: ['پرشی', 'شاد', 'بازیگوش', 'ریلز', 'کلمه‌به‌کلمه'],
  defaults: { textColor: '#FFFFFF', highlightColor: '#FF3D7F', maxWords: 4 },
  params: [param.color('strokeColor', 'رنگ دورخط', '#14001F')],
  layout: { maxLines: 2, charWidthEm: 0.58, sizeFactor: 1.12, weight: 900, lineHeight: 1.45, widthFactor: 0.94, wordExtraEm: 0.12 },
  css: ({ scope, fontPx, p }) => `
${scope.s('w')}{margin:0 ${px(fontPx * 0.05)};text-shadow:${captionStroke(p.color('strokeColor'), fontPx, 0.07)};transform-origin:50% 100%;}`,
  vars: ({ textColor, highlight }) => ({ text: textColor, hl: highlight }),
  script: () => `
function groupIn(el, t0, t1, ws) {
  fadeIn(el, t0, t1, { opacity: 0, yPercent: 25 }, { opacity: 1, yPercent: 0, ease: "power3.out" }, 0.2);
}
function wordOn(w, ts, te, tn, i, el, t1) {
  var up = act(ts, t1, 0.12);
  var down = Math.max(0.01, Math.min(0.42, t1 - ts - up));
  tl.to(w, { yPercent: -30, scaleY: 1.12, scaleX: 0.94, color: V.hl, duration: up, ease: "power2.out" }, ts);
  tl.to(w, { yPercent: 0, scaleY: 1, scaleX: 1, duration: down, ease: "bounce.out" }, ts + up);
  if (tn < t1) tl.to(w, { color: V.text, duration: act(tn, t1, 0.1) }, Math.max(tn, ts + up));
}
function groupOut(el, t0, t1) {
  fadeOut(el, t0, t1, { opacity: 0, yPercent: -15, ease: "power2.in" }, 0.12);
}`,
});
