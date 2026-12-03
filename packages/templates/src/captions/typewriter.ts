import { px } from '../lib/css';
import { defineCaptionStyle } from '../lib/captions';
import { param } from '../lib/params';

/**
 * Typewriter: words are typed one by one into a dark card with a blinking caret. Persian letters
 * join, so typing is word-by-word (never letter-by-letter).
 */
export const typewriterCaption = defineCaptionStyle({
  id: 'caption.typewriter',
  nameFa: 'تایپی',
  descriptionFa: 'کلمه‌ها مثل ماشین تحریر یکی‌یکی داخل کادر تیره تایپ می‌شوند و نشانگر چشمک می‌زند.',
  tags: ['تایپ', 'ماشین تحریر', 'روایی', 'آموزشی', 'کلمه‌به‌کلمه'],
  category: 'education',
  defaults: { textColor: '#FFFFFF', highlightColor: '#4ADE80', maxWords: 7 },
  params: [param.color('cardColor', 'رنگ کادر', '#0E0F14D9')],
  layout: { maxLines: 2, charWidthEm: 0.55, sizeFactor: 0.86, weight: 700, lineHeight: 1.55, widthFactor: 0.86, wordExtraEm: 0.06 },
  groupTail: (scope) => `<span class="${scope.c('caret')}"></span>`,
  css: ({ scope, fontPx, highlight, p }) => `
${scope.s('g')}{text-align:start;text-wrap:wrap;background:${p.color('cardColor')};padding:${px(fontPx * 0.22)} ${px(fontPx * 0.5)} ${px(fontPx * 0.28)};border-radius:${px(fontPx * 0.32)};box-shadow:0 ${px(fontPx * 0.12)} ${px(fontPx * 0.5)} rgba(0, 0, 0, 0.35);}
${scope.s('w')}{display:none;margin:0 ${px(fontPx * 0.03)};}
${scope.s('caret')}{display:inline-block;width:${px(Math.max(2, fontPx * 0.08))};height:${px(fontPx * 0.95)};margin-inline-start:${px(fontPx * 0.1)};background:${highlight};border-radius:${px(fontPx * 0.04)};vertical-align:middle;}`,
  vars: ({ textColor, highlight }) => ({ text: textColor, hl: highlight }),
  script: () => `
function groupIn(el, t0, t1) {
  fadeIn(el, t0, t1, { opacity: 0, yPercent: 12 }, { opacity: 1, yPercent: 0, ease: "power2.out" }, 0.14);
  var caret = el.querySelector("." + P + "caret");
  if (caret) {
    var blinks = Math.min(240, Math.floor((t1 - t0) / 0.45));
    for (var k = 1; k <= blinks; k++) tl.set(caret, { opacity: k % 2 ? 0 : 1 }, t0 + k * 0.45);
  }
}
function wordOn(w, ts, te, tn, i, el, t1) {
  tl.set(w, { display: "inline-block" }, ts);
  tl.fromTo(w, { color: V.hl, yPercent: 12 }, { color: V.text, yPercent: 0, duration: Math.max(0.01, Math.min(0.35, t1 - ts)), ease: "power2.out", immediateRender: false }, ts);
}
function groupOut(el, t0, t1) {
  fadeOut(el, t0, t1, { opacity: 0, ease: "power1.in" }, 0.1);
}`,
});
