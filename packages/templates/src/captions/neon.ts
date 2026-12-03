import { mixColors, px } from '../lib/css';
import { neonShadow } from '../lib/effects';
import { defineCaptionStyle } from '../lib/captions';

/** Neon: glowing tube letters; the spoken word flickers on at full brightness. */
export const neonCaption = defineCaptionStyle({
  id: 'caption.neon',
  nameFa: 'نئون',
  descriptionFa: 'کلمه‌ها مثل تابلوی نئون می‌درخشند؛ کلمهٔ در حال گفتن با یک چشمک کوتاه روشن می‌شود. مناسب فضای شب و موسیقی.',
  tags: ['نئون', 'درخشان', 'شب', 'موسیقی', 'کلمه‌به‌کلمه'],
  premium: true,
  defaults: { textColor: '#F2FEFF', highlightColor: '#00E5FF', maxWords: 4 },
  layout: { maxLines: 2, charWidthEm: 0.56, sizeFactor: 1.08, weight: 800, lineHeight: 1.4, widthFactor: 0.9, wordExtraEm: 0.12 },
  css: ({ scope, fontPx, highlight, textColor }) => `
${scope.s('w')}{margin:0 ${px(fontPx * 0.06)};color:${mixColors(textColor, highlight, 0.55)};opacity:0.68;text-shadow:${neonShadow(highlight, fontPx, 0.3)};}`,
  vars: ({ fontPx, highlight, textColor }) => ({
    dim: neonShadow(highlight, fontPx, 0.3),
    on: neonShadow(highlight, fontPx, 1),
    lit: neonShadow(highlight, fontPx, 0.6),
    dimColor: mixColors(textColor, highlight, 0.55),
    onColor: textColor,
    litColor: mixColors(textColor, highlight, 0.25),
  }),
  script: () => `
function groupIn(el, t0, t1) {
  fadeIn(el, t0, t1, { opacity: 0 }, { opacity: 1, ease: "power1.out" }, 0.18);
}
function wordOn(w, ts, te, tn, i, el, t1) {
  var a = act(ts, t1, 0.16);
  tl.fromTo(w, { textShadow: V.dim, color: V.dimColor, opacity: 0.68 },
    { textShadow: V.on, color: V.onColor, opacity: 1, duration: a, ease: "power1.out", immediateRender: false }, ts);
  // quick neon flicker right after ignition
  if (t1 - ts > a + 0.12) {
    tl.to(w, { opacity: 0.55, duration: 0.03, ease: "none" }, ts + a);
    tl.to(w, { opacity: 1, duration: 0.05, ease: "none" }, ts + a + 0.04);
  }
  if (tn < t1) {
    tl.fromTo(w, { textShadow: V.on, color: V.onColor }, { textShadow: V.lit, color: V.litColor, duration: act(tn, t1, 0.18), immediateRender: false }, tn);
  }
}
function groupOut(el, t0, t1) {
  fadeOut(el, t0, t1, { opacity: 0, ease: "power1.in" }, 0.12);
}`,
});
