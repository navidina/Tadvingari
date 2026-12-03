import { px } from '../lib/css';
import { softShadow } from '../lib/effects';
import { defineCaptionStyle } from '../lib/captions';
import { param } from '../lib/params';

/** Box highlight: a rounded colour box snaps behind the spoken word. */
export const boxCaption = defineCaptionStyle({
  id: 'caption.box',
  nameFa: 'باکس رنگی',
  descriptionFa: 'یک کادر رنگی گرد پشت کلمهٔ در حال گفتن ظاهر می‌شود؛ خوانا و حرفه‌ای روی هر تصویری.',
  tags: ['باکس', 'هایلایت', 'حرفه‌ای', 'ریلز', 'کلمه‌به‌کلمه'],
  defaults: { textColor: '#FFFFFF', highlightColor: '#7C3AED', maxWords: 4 },
  params: [param.color('boxTextColor', 'رنگ متن داخل کادر', '#FFFFFF')],
  layout: { maxLines: 2, charWidthEm: 0.58, sizeFactor: 1.05, weight: 900, lineHeight: 1.5, widthFactor: 0.94, wordExtraEm: 0.4 },
  wordInner: (word, scope) => `<span class="${scope.c('bx')}"></span><span class="${scope.c('t')}">${word}</span>`,
  css: ({ scope, fontPx, highlight }) => `
${scope.s('w')}{margin:0 ${px(fontPx * 0.04)};padding:0 ${px(fontPx * 0.16)};isolation:isolate;text-shadow:${softShadow(fontPx, 0.7)};}
${scope.s('bx')}{position:absolute;left:0;right:0;top:${px(fontPx * 0.12)};bottom:${px(fontPx * 0.02)};border-radius:${px(fontPx * 0.2)};background:${highlight};opacity:0;z-index:0;box-shadow:0 ${px(fontPx * 0.06)} ${px(fontPx * 0.18)} rgba(0, 0, 0, 0.35);}
${scope.s('t')}{position:relative;z-index:1;}`,
  vars: ({ textColor, p }) => ({ text: textColor, boxText: p.color('boxTextColor') }),
  script: () => `
function groupIn(el, t0, t1) {
  fadeIn(el, t0, t1, { opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1, ease: "power3.out" }, 0.16);
}
function wordOn(w, ts, te, tn, i, el, t1) {
  var bx = w.querySelector("." + P + "bx"), t = w.querySelector("." + P + "t");
  var a = act(ts, t1, 0.12);
  tl.fromTo(bx, { opacity: 0, scale: 0.55, rotation: -4 }, { opacity: 1, scale: 1, rotation: -2, duration: a, ease: "back.out(2.4)", immediateRender: false }, ts);
  tl.to(t, { color: V.boxText, duration: 0.01 }, ts);
  if (tn < t1) {
    var b = act(tn, t1, 0.1);
    tl.to(bx, { opacity: 0, scale: 0.9, duration: b, ease: "power2.in" }, tn);
    tl.to(t, { color: V.text, duration: b }, tn);
  }
}
function groupOut(el, t0, t1) {
  fadeOut(el, t0, t1, { opacity: 0, ease: "power1.in" }, 0.1);
}`,
});
