import { px } from '../lib/css';
import { defineCaptionStyle } from '../lib/captions';
import { param } from '../lib/params';

/** Gradient: a colour gradient wipes through each word (right-to-left) as it is spoken. */
export const gradientCaption = defineCaptionStyle({
  id: 'caption.gradient',
  nameFa: 'گرادیانی',
  descriptionFa: 'رنگ گرادیانی هم‌زمان با گفتار از راست به چپ روی هر کلمه جاری می‌شود؛ جذاب و امروزی.',
  tags: ['گرادیان', 'رنگی', 'مدرن', 'اینستاگرام', 'کلمه‌به‌کلمه'],
  premium: true,
  defaults: { textColor: '#FFFFFF', highlightColor: '#FFC83D', maxWords: 4 },
  params: [
    param.color('gradientMid', 'رنگ میانی گرادیان', '#FF4D6D'),
    param.color('gradientEnd', 'رنگ پایانی گرادیان', '#A855F7'),
  ],
  layout: { maxLines: 2, charWidthEm: 0.58, sizeFactor: 1.12, weight: 900, lineHeight: 1.42, widthFactor: 0.94, wordExtraEm: 0.14 },
  css: ({ scope, fontPx, highlight, textColor, p }) => `
${scope.s('g')}{filter:drop-shadow(0 ${px(fontPx * 0.05)} ${px(fontPx * 0.06)} rgba(0, 0, 0, 0.55)) drop-shadow(0 0 ${px(fontPx * 0.2)} rgba(0, 0, 0, 0.25));}
${scope.s('w')}{margin:0 ${px(fontPx * 0.02)};padding:0 ${px(fontPx * 0.05)};color:transparent;-webkit-text-fill-color:transparent;-webkit-background-clip:text;background-clip:text;background-repeat:no-repeat;background-image:linear-gradient(to left, ${highlight}, ${p.color('gradientMid')} 55%, ${p.color('gradientEnd')}), linear-gradient(${textColor}, ${textColor});background-size:0% 100%, 100% 100%;background-position:100% 0, 0 0;}
${scope.s('ltr')} ${scope.s('w')}{background-image:linear-gradient(to right, ${highlight}, ${p.color('gradientMid')} 55%, ${p.color('gradientEnd')}), linear-gradient(${textColor}, ${textColor});background-position:0 0, 0 0;}`,
  script: () => `
function groupIn(el, t0, t1) {
  fadeIn(el, t0, t1, { opacity: 0, yPercent: 14, scale: 0.97 }, { opacity: 1, yPercent: 0, scale: 1, ease: "power3.out" }, 0.2);
}
function wordOn(w, ts, te, tn, i, el, t1) {
  var d = Math.max(0.01, Math.min(Math.max(te - ts, 0.18), 0.4, t1 - ts));
  tl.fromTo(w, { backgroundSize: "0% 100%, 100% 100%" }, { backgroundSize: "100% 100%, 100% 100%", duration: d, ease: "power1.inOut", immediateRender: false }, ts);
  var a = act(ts, t1, 0.12);
  tl.to(w, { scale: 1.08, duration: a, ease: "power2.out" }, ts);
  tl.to(w, { scale: 1, duration: Math.max(0.01, Math.min(0.2, t1 - ts - a)), ease: "power2.inOut" }, ts + a);
}
function groupOut(el, t0, t1) {
  fadeOut(el, t0, t1, { opacity: 0, yPercent: -10, ease: "power2.in" }, 0.12);
}`,
});
