import { px } from '../lib/css';
import { captionStroke } from '../lib/effects';
import { defineCaptionStyle } from '../lib/captions';
import { param } from '../lib/params';

/** Karaoke: bold white words with a black outline; the spoken word lights up and grows. */
export const karaokeCaption = defineCaptionStyle({
  id: 'caption.karaoke',
  nameFa: 'کارائوکه',
  descriptionFa: 'متن درشت با دورخط مشکی؛ هر کلمه هم‌زمان با گفتار رنگی و کمی بزرگ می‌شود. پرطرفدارترین سبک ریلز.',
  tags: ['کارائوکه', 'ریلز', 'هایلایت', 'پرطرفدار', 'کلمه‌به‌کلمه'],
  defaults: { textColor: '#FFFFFF', highlightColor: '#FFD400', maxWords: 5 },
  params: [param.color('strokeColor', 'رنگ دورخط', '#000000')],
  layout: { maxLines: 2, charWidthEm: 0.58, sizeFactor: 1.05, weight: 900, lineHeight: 1.38, widthFactor: 0.94, wordExtraEm: 0.12 },
  css: ({ scope, fontPx, p }) => `
${scope.s('w')}{margin:0 ${px(fontPx * 0.05)};text-shadow:${captionStroke(p.color('strokeColor'), fontPx)};transform-origin:50% 60%;}`,
  vars: ({ textColor, highlight }) => ({ text: textColor, hl: highlight }),
  script: () => `
function groupIn(el, t0, t1) {
  fadeIn(el, t0, t1, { opacity: 0, scale: 0.9, yPercent: 8 }, { opacity: 1, scale: 1, yPercent: 0, ease: "back.out(2)" }, 0.2);
}
function wordOn(w, ts, te, tn, i, el, t1) {
  var a = act(ts, tn, 0.09);
  tl.to(w, { color: V.hl, scale: 1.14, duration: a, ease: "power2.out" }, ts);
  if (tn < t1) tl.to(w, { color: V.text, scale: 1, duration: act(tn, t1, 0.1), ease: "power2.inOut" }, tn);
}
function groupOut(el, t0, t1) {
  fadeOut(el, t0, t1, { opacity: 0, scale: 0.96, ease: "power1.in" }, 0.1);
}`,
});
