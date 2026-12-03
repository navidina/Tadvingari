import { px, readableOn, withAlpha } from '../lib/css';
import { softShadow } from '../lib/effects';
import { anchorCss, type Position } from '../lib/layout';
import { defineMotion } from '../lib/motion';
import { param, POSITION_OPTIONS } from '../lib/params';
import { linesToHtml, textToHtml } from '../lib/text';

/** Bold headline: words rise out of a mask one by one, an accent bar and a pill subtitle follow. */
export const titleMotion = defineMotion({
  id: 'motion.title',
  nameFa: 'عنوان پرانرژی',
  descriptionFa: 'تیتر درشت که کلمه‌به‌کلمه از پایین بالا می‌آید، با خط تأکیدی و زیرعنوان در کادر رنگی.',
  tags: ['عنوان', 'تیتر', 'هوک', 'شروع ویدیو', 'متن'],
  category: 'general',
  defaultDuration: 4,
  params: [
    param.textarea('title', 'عنوان', 'فروش ویژهٔ پاییزه', { maxLength: 80 }),
    param.text('subtitle', 'زیرعنوان', 'فقط تا پایان این هفته', { maxLength: 80 }),
    param.color('textColor', 'رنگ عنوان', '#FFFFFF'),
    param.color('accentColor', 'رنگ تأکید', '#FFD400'),
    param.select('position', 'جایگاه', 'center', POSITION_OPTIONS),
    param.boolean('backdrop', 'پس‌زمینهٔ تیره پشت متن', false),
    param.number('size', 'اندازهٔ متن', 100, { min: 50, max: 160, step: 5, unit: '%' }),
    param.font(),
  ],
  build: ({ scope, frame, p, h, u }) => {
    const { s, c } = scope;
    const accent = p.color('accentColor');
    const text = p.color('textColor');
    const fs = h * (p.number('size') / 100);
    const title = linesToHtml(p.text('title'), {
      wordClass: c('wm'),
      ltrClass: c('ltr'),
      inner: (w) => `<span class="${c('w')}">${w}</span>`,
    });
    const subtitle = p.text('subtitle');
    const html = `<div class="${c('anchor')}"><div class="${c('box')}">
<div class="${c('bar')}"></div>
<div class="${c('title')}">${title.html}</div>
${subtitle ? `<div class="${c('sub')}">${textToHtml(subtitle)}</div>` : ''}
</div></div>`;
    const css = `${s('anchor')}{${anchorCss(frame, p.select<Position>('position'))}}
${s('box')}{display:flex;flex-direction:column;align-items:center;gap:${px(22 * u)};max-width:100%;text-align:center;${p.boolean('backdrop') ? `background:rgba(8, 8, 14, 0.55);padding:${px(40 * u)} ${px(48 * u)};border-radius:${px(36 * u)};` : ''}}
${s('bar')}{width:${px(120 * u)};height:${px(12 * u)};border-radius:${px(6 * u)};background:${accent};transform-origin:100% 50%;}
${s('title')}{font-size:${px(fs)};font-weight:900;line-height:1.22;color:${text};text-shadow:${softShadow(fs, 0.45)};text-wrap:balance;}
${s('wm')}{display:inline-block;overflow:hidden;vertical-align:bottom;padding:0.14em 0.06em 0.3em;margin:-0.14em 0 -0.3em;}
${s('w')}{display:inline-block;}
${s('ltr')}{unicode-bidi:isolate;direction:ltr;}
${s('sub')}{font-size:${px(fs * 0.4)};font-weight:700;line-height:1.5;color:${readableOn(accent)};background:${accent};padding:${px(fs * 0.06)} ${px(fs * 0.24)} ${px(fs * 0.1)};border-radius:${px(fs * 0.3)};opacity:0;box-shadow:0 ${px(8 * u)} ${px(28 * u)} ${withAlpha(accent, 0.45)};}`;
    const script = `
var bar = q("bar"), words = qa("w"), sub = q("sub"), title = q("title");
var n = Math.max(1, words.length);
var gap = Math.min(0.09, IN * 0.45 / n);
tl.fromTo(bar, { scaleX: 0 }, { scaleX: 1, duration: dd(0, IN * 0.5), ease: "power3.out" }, at(0));
words.forEach(function (w, i) {
  var r = 0.08 + i * gap;
  tl.fromTo(w, { yPercent: 115, rotation: 5 }, { yPercent: 0, rotation: 0, duration: dd(r, IN * 0.65), ease: "power4.out" }, at(r));
});
if (sub) tl.fromTo(sub, { opacity: 0, scale: 0.7, yPercent: 30 }, { opacity: 1, scale: 1, yPercent: 0, duration: dd(IN * 0.55, IN * 0.45), ease: "back.out(2.2)" }, at(IN * 0.55));
if (OUT_AT - T0 > IN + 0.2) tl.fromTo(title, { scale: 1 }, { scale: 1.04, duration: OUT_AT - T0 - IN, ease: "none" }, T0 + IN);
var st = Math.min(0.03, OUT * 0.3 / n);
words.forEach(function (w, i) {
  tl.to(w, { yPercent: -115, duration: Math.max(0.01, OUT - n * st), ease: "power3.in" }, OUT_AT + i * st);
});
tl.to(bar, { scaleX: 0, transformOrigin: "0% 50%", duration: OUT * 0.8, ease: "power2.in" }, OUT_AT);
if (sub) tl.to(sub, { opacity: 0, scale: 0.85, duration: OUT * 0.8, ease: "power2.in" }, OUT_AT);`;
    return { html, css, script };
  },
});
