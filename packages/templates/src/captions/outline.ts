import { px, withAlpha } from '../lib/css';
import { defineCaptionStyle } from '../lib/captions';
import { param } from '../lib/params';

/** Outline: hollow stroked words that fill with colour as they are spoken. */
export const outlineCaption = defineCaptionStyle({
  id: 'caption.outline',
  nameFa: 'دورخط توخالی',
  descriptionFa: 'کلمه‌ها ابتدا توخالی با دورخط سفیدند و هنگام گفتن با رنگ پر می‌شوند؛ مینیمال و چشمگیر.',
  tags: ['دورخط', 'توخالی', 'مینیمال', 'استروک', 'کلمه‌به‌کلمه'],
  defaults: { textColor: '#FFFFFF', highlightColor: '#FFD400', maxWords: 4 },
  params: [param.color('strokeColor', 'رنگ دورخط', '#FFFFFF')],
  layout: { maxLines: 2, charWidthEm: 0.58, sizeFactor: 1.18, weight: 900, lineHeight: 1.36, widthFactor: 0.94, wordExtraEm: 0.12 },
  css: ({ scope, fontPx, p, textColor }) => `
${scope.s('g')}{filter:drop-shadow(0 ${px(fontPx * 0.04)} ${px(fontPx * 0.08)} rgba(0, 0, 0, 0.6));}
${scope.s('w')}{margin:0 ${px(fontPx * 0.05)};color:${withAlpha(textColor, 0)};-webkit-text-stroke:${px(Math.max(1.5, fontPx * 0.035))} ${p.color('strokeColor')};}`,
  vars: ({ textColor, highlight }) => ({ text: textColor, hl: highlight, clear: withAlpha(textColor, 0) }),
  script: () => `
function groupIn(el, t0, t1) {
  fadeIn(el, t0, t1, { opacity: 0, scale: 1.06 }, { opacity: 1, scale: 1, ease: "power2.out" }, 0.18);
}
function wordOn(w, ts, te, tn, i, el, t1) {
  var a = act(ts, t1, 0.1);
  tl.fromTo(w, { color: V.clear, scale: 1 }, { color: V.hl, scale: 1.1, duration: a, ease: "power2.out", immediateRender: false }, ts);
  tl.to(w, { scale: 1, duration: Math.max(0.01, Math.min(0.18, t1 - ts - a)), ease: "power2.inOut" }, ts + a);
  if (tn < t1) tl.to(w, { color: V.text, duration: act(tn, t1, 0.12) }, Math.max(tn, ts + a));
}
function groupOut(el, t0, t1) {
  fadeOut(el, t0, t1, { opacity: 0, ease: "power1.in" }, 0.1);
}`,
});
