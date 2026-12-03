import { px } from '../lib/css';
import { defineCaptionStyle } from '../lib/captions';
import { param } from '../lib/params';

/** Classic two-line subtitles on a translucent box (TV / YouTube style). */
export const classicCaption = defineCaptionStyle({
  id: 'caption.classic',
  nameFa: 'کلاسیک دوخطی',
  descriptionFa: 'زیرنویس دوخطی استاندارد با کادر نیمه‌شفاف پشت هر خط؛ مناسب مصاحبه، آموزش و ویدیوهای طولانی.',
  tags: ['کلاسیک', 'دوخطی', 'زیرنویس', 'آموزشی', 'مصاحبه'],
  category: 'general',
  defaults: { textColor: '#FFFFFF', highlightColor: '#FFD400', maxWords: 12 },
  params: [
    param.color('boxColor', 'رنگ کادر پشت متن', '#000000A6'),
    param.boolean('highlightSpoken', 'رنگی شدن کلمهٔ در حال گفتن', false),
  ],
  lineWrap: true,
  layout: { maxLines: 2, charWidthEm: 0.52, sizeFactor: 0.78, weight: 600, lineHeight: 1.78, widthFactor: 0.92, wordExtraEm: 0.04 },
  css: ({ scope, fontPx, p }) => `
${scope.s('ln')}{background:${p.color('boxColor')};-webkit-box-decoration-break:clone;box-decoration-break:clone;padding:${px(fontPx * 0.1)} ${px(fontPx * 0.42)} ${px(fontPx * 0.16)};border-radius:${px(fontPx * 0.16)};}
${scope.s('w')}{margin:0 ${px(fontPx * 0.02)};}`,
  vars: ({ textColor, highlight, p }) => ({ text: textColor, hl: highlight, spoken: p.boolean('highlightSpoken') }),
  script: () => `
function groupIn(el, t0, t1) {
  fadeIn(el, t0, t1, { opacity: 0 }, { opacity: 1, ease: "none" }, 0.12);
}
function wordOn(w, ts, te, tn, i, el, t1) {
  if (!V.spoken) return;
  tl.to(w, { color: V.hl, duration: act(ts, t1, 0.06) }, ts);
  if (tn < t1) tl.to(w, { color: V.text, duration: act(tn, t1, 0.08) }, tn);
}
function groupOut(el, t0, t1) {
  fadeOut(el, t0, t1, { opacity: 0, ease: "none" }, 0.1);
}`,
});
