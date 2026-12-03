import { px } from '../lib/css';
import { captionStroke } from '../lib/effects';
import { defineCaptionStyle } from '../lib/captions';
import { param } from '../lib/params';

/** Pop-in: few huge words; each one pops in with an elastic overshoot exactly when spoken. */
export const popCaption = defineCaptionStyle({
  id: 'caption.pop',
  nameFa: 'پاپ کلمه‌به‌کلمه',
  descriptionFa: 'کلمه‌ها یکی‌یکی و با جهش فنری ظاهر می‌شوند؛ دو تا سه کلمهٔ درشت در هر نما، مناسب ویدیوهای پرانرژی.',
  tags: ['پاپ', 'پرانرژی', 'ریلز', 'تیک‌تاک', 'کلمه‌به‌کلمه'],
  defaults: { textColor: '#FFFFFF', highlightColor: '#2BE070', maxWords: 3 },
  params: [param.color('strokeColor', 'رنگ دورخط', '#000000')],
  layout: { maxLines: 2, charWidthEm: 0.58, sizeFactor: 1.3, weight: 900, lineHeight: 1.3, widthFactor: 0.92, wordExtraEm: 0.12 },
  css: ({ scope, fontPx, p }) => `
${scope.s('g')}{opacity:1;}
${scope.s('w')}{margin:0 ${px(fontPx * 0.05)};opacity:0;text-shadow:${captionStroke(p.color('strokeColor'), fontPx, 0.08)};transform-origin:50% 70%;}`,
  vars: ({ textColor, highlight }) => ({ text: textColor, hl: highlight }),
  script: () => `
function groupIn(el, t0, t1, ws) {}
function wordOn(w, ts, te, tn, i, el, t1) {
  var d = Math.max(0.01, Math.min(0.32, t1 - ts));
  tl.fromTo(w, { opacity: 0, scale: 0.25, yPercent: 45, rotation: i % 2 ? 7 : -7 },
    { opacity: 1, scale: 1, yPercent: 0, rotation: 0, duration: d, ease: "back.out(2.8)", immediateRender: false }, ts);
  tl.to(w, { color: V.hl, duration: 0.01 }, ts);
  if (tn < t1) tl.to(w, { color: V.text, duration: act(tn, t1, 0.08) }, tn);
}
function groupOut(el, t0, t1, ws) {
  var d = inDur(t0, t1, 0.12);
  tl.to(ws, { opacity: 0, scale: 0.85, duration: d, ease: "power2.in" }, t1 - d);
}`,
});
