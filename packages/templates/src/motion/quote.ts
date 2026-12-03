import { px, withAlpha } from '../lib/css';
import { softShadow } from '../lib/effects';
import { anchorCss, type Position } from '../lib/layout';
import { defineMotion } from '../lib/motion';
import { param, POSITION_OPTIONS } from '../lib/params';
import { linesToHtml } from '../lib/text';
import { escapeHtml } from '../util';

/** Quote: large guillemets, the quote fades in word by word out of a blur, then the author. */
export const quoteMotion = defineMotion({
  id: 'motion.quote',
  nameFa: 'نقل‌قول',
  descriptionFa: 'جملهٔ الهام‌بخش یا نظر مشتری که کلمه‌به‌کلمه از حالت محو ظاهر می‌شود، با گیومه‌های درشت و نام گوینده.',
  tags: ['نقل‌قول', 'جمله', 'انگیزشی', 'نظر مشتری', 'رضایت'],
  category: 'education',
  defaultDuration: 6,
  params: [
    param.textarea('quote', 'متن نقل‌قول', 'موفقیت مجموعهٔ تلاش‌های کوچکی است که هر روز تکرار می‌شوند.', { maxLength: 220 }),
    param.text('author', 'گوینده', 'رابرت کالیر', { maxLength: 50 }),
    param.color('accentColor', 'رنگ گیومه و خط', '#F59E0B'),
    param.color('textColor', 'رنگ متن', '#FFFFFF'),
    param.boolean('panel', 'کادر پشت متن', true),
    param.select('position', 'جایگاه', 'center', POSITION_OPTIONS),
    param.font(),
  ],
  build: ({ scope, frame, p, h, u }) => {
    const { s, c } = scope;
    const accent = p.color('accentColor');
    const text = p.color('textColor');
    const quote = p.text('quote');
    const words = linesToHtml(quote, { wordClass: c('w'), ltrClass: c('ltr') });
    const fs = h * (words.count > 16 ? 0.44 : words.count > 9 ? 0.52 : 0.62);
    const author = p.text('author');
    const html = `<div class="${c('anchor')}"><div class="${c('card')}">
<div class="${c('mark')}">«</div>
<div class="${c('q')}">${words.html}</div>
${author ? `<div class="${c('by')}"><i class="${c('line')}"></i><span class="${c('author')}">${escapeHtml(author)}</span></div>` : ''}
</div></div>`;
    const css = `${s('anchor')}{${anchorCss(frame, p.select<Position>('position'))}}
${s('card')}{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:${px(fs * 0.5)};max-width:100%;${p.boolean('panel') ? `background:rgba(10, 10, 16, 0.58);padding:${px(fs * 1.6)} ${px(fs * 1.1)} ${px(fs * 1.1)};border-radius:${px(fs * 0.9)};border-top:${px(6 * u)} solid ${accent};` : `padding-top:${px(fs * 1.2)};`}}
${s('mark')}{position:absolute;top:${px(-fs * 0.55)};right:${px(fs * 0.7)};font-size:${px(fs * 3.2)};font-weight:900;line-height:1;color:${accent};text-shadow:0 ${px(8 * u)} ${px(24 * u)} ${withAlpha(accent, 0.45)};}
${s('q')}{font-size:${px(fs)};font-weight:700;line-height:1.65;color:${text};text-shadow:${softShadow(fs, 0.5)};text-wrap:pretty;}
${s('w')}{display:inline-block;opacity:0;}
${s('ltr')}{unicode-bidi:isolate;direction:ltr;}
${s('by')}{display:flex;align-items:center;gap:${px(fs * 0.4)};opacity:0;}
${s('line')}{display:block;width:${px(fs * 1.4)};height:${px(Math.max(2, fs * 0.08))};background:${accent};border-radius:${px(fs * 0.04)};transform-origin:100% 50%;}
${s('author')}{font-size:${px(fs * 0.7)};font-weight:600;color:${withAlpha(text, 0.85)};}`;
    const script = `
var card = q("card"), mark = q("mark"), words = qa("w"), by = q("by"), line = q("line");
tl.fromTo(card, { opacity: 0, yPercent: 8 }, { opacity: 1, yPercent: 0, duration: dd(0, IN * 0.5), ease: "power3.out" }, at(0));
tl.fromTo(mark, { scale: 0, rotation: -40 }, { scale: 1, rotation: 0, duration: dd(IN * 0.2, 0.5), ease: "back.out(2.5)" }, at(IN * 0.2));
var startR = IN * 0.45, avail = Math.max(0.3, (OUT_AT - T0) * 0.55 - startR);
var gap = Math.min(0.16, avail / Math.max(1, words.length));
words.forEach(function (w, i) {
  var r = startR + i * gap;
  tl.fromTo(w, { opacity: 0, yPercent: 30, filter: "blur(6px)" }, { opacity: 1, yPercent: 0, filter: "blur(0px)", duration: dd(r, 0.45), ease: "power2.out" }, at(r));
});
var rb = startR + words.length * gap + 0.1;
if (by) {
  tl.fromTo(by, { opacity: 0 }, { opacity: 1, duration: dd(rb, 0.3) }, at(rb));
  tl.fromTo(line, { scaleX: 0 }, { scaleX: 1, duration: dd(rb, 0.45), ease: "power3.out" }, at(rb));
}
tl.to(card, { opacity: 0, yPercent: -6, duration: OUT, ease: "power2.in" }, OUT_AT);`;
    return { html, css, script };
  },
});
