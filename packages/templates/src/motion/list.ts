import { px, readableOn, withAlpha } from '../lib/css';
import { softShadow } from '../lib/effects';
import { icons } from '../lib/icons';
import { anchorCss, type Position } from '../lib/layout';
import { defineMotion } from '../lib/motion';
import { param, POSITION_OPTIONS } from '../lib/params';
import { faDigits } from '../lib/text';
import { escapeHtml } from '../util';

/** Bullet list: a title, then items slide in one by one with drawn check marks or numbers. */
export const listMotion = defineMotion({
  id: 'motion.list',
  nameFa: 'فهرست نکات',
  descriptionFa: 'عنوان و چند نکته که یکی‌یکی با تیک یا شماره وارد می‌شوند؛ برای آموزش، معرفی ویژگی‌های محصول و مزایا.',
  tags: ['فهرست', 'نکات', 'آموزش', 'ویژگی‌ها', 'لیست'],
  category: 'education',
  defaultDuration: 6,
  params: [
    param.text('title', 'عنوان', '۳ دلیل برای خرید از ما', { maxLength: 50 }),
    param.textarea('items', 'موارد (هر خط یک مورد)', 'ارسال رایگان به سراسر ایران\nضمانت بازگشت ۷ روزه\nپشتیبانی واقعی و سریع', {
      maxLength: 300,
      helpFa: 'حداکثر ۶ مورد',
    }),
    param.select('marker', 'نشانه', 'check', [
      { value: 'check', labelFa: 'تیک' },
      { value: 'number', labelFa: 'شماره' },
      { value: 'dot', labelFa: 'نقطه' },
    ]),
    param.color('accentColor', 'رنگ تأکید', '#22C55E'),
    param.color('textColor', 'رنگ متن', '#FFFFFF'),
    param.boolean('panel', 'کادر شیشه‌ای پشت فهرست', true),
    param.select('position', 'جایگاه', 'center', POSITION_OPTIONS),
    param.font(),
  ],
  build: ({ scope, frame, p, h, u }) => {
    const { s, c } = scope;
    const accent = p.color('accentColor');
    const text = p.color('textColor');
    const items = p.lines('items', 6);
    const marker = p.select('marker');
    const fs = h * (items.length > 4 ? 0.36 : 0.42);
    const title = p.text('title');
    const mark = (i: number) =>
      marker === 'check' ? icons.check() : marker === 'number' ? `<b>${faDigits(i + 1)}</b>` : '<i></i>';
    const html = `<div class="${c('anchor')}"><div class="${c('panel')}">
${title ? `<div class="${c('title')}">${escapeHtml(title)}</div>` : ''}
<div class="${c('items')}">
${items.map((it, i) => `<div class="${c('item')}"><span class="${c('mk')}">${mark(i)}</span><span class="${c('it')}">${escapeHtml(it)}</span></div>`).join('\n')}
</div>
</div></div>`;
    const css = `${s('anchor')}{${anchorCss(frame, p.select<Position>('position'))}}
${s('panel')}{display:flex;flex-direction:column;gap:${px(fs * 0.7)};max-width:100%;${p.boolean('panel') ? `background:rgba(12, 12, 20, 0.55);border:${px(2 * u)} solid rgba(255, 255, 255, 0.14);padding:${px(fs * 1.1)} ${px(fs * 1.1)};border-radius:${px(fs * 1.1)};box-shadow:0 ${px(30 * u)} ${px(70 * u)} rgba(0, 0, 0, 0.35);` : ''}}
${s('title')}{font-size:${px(fs * 1.35)};font-weight:900;line-height:1.35;color:${text};text-shadow:${softShadow(fs, 0.5)};}
${s('title')}::after{content:"";display:block;width:${px(fs * 2.4)};height:${px(Math.max(3, fs * 0.12))};margin-top:${px(fs * 0.3)};border-radius:${px(fs * 0.06)};background:${accent};}
${s('items')}{display:flex;flex-direction:column;gap:${px(fs * 0.55)};}
${s('item')}{display:flex;align-items:center;gap:${px(fs * 0.5)};opacity:0;}
${s('mk')}{flex:none;display:inline-flex;align-items:center;justify-content:center;width:${px(fs * 1.35)};height:${px(fs * 1.35)};border-radius:50%;background:${accent};color:${readableOn(accent)};box-shadow:0 0 0 ${px(fs * 0.12)} ${withAlpha(accent, 0.25)};}
${s('mk')} svg{width:62%;height:62%;}
${s('mk')} svg path{stroke-dasharray:1;stroke-dashoffset:1;}
${s('mk')} b{font-size:${px(fs * 0.78)};font-weight:900;line-height:1;}
${s('mk')} i{display:block;width:34%;height:34%;border-radius:50%;background:${readableOn(accent)};}
${s('it')}{font-size:${px(fs)};font-weight:700;line-height:1.5;color:${text};text-shadow:${softShadow(fs, 0.45)};}`;
    const script = `
var panel = q("panel"), title = q("title"), items = qa("item");
tl.fromTo(panel, { opacity: 0, scale: 0.92, yPercent: 6 }, { opacity: 1, scale: 1, yPercent: 0, duration: dd(0, IN * 0.6), ease: "power3.out" }, at(0));
if (title) tl.fromTo(title, { opacity: 0, x: 60 }, { opacity: 1, x: 0, duration: dd(IN * 0.25, 0.5), ease: "power3.out" }, at(IN * 0.25));
var startR = IN * 0.7, avail = Math.max(0.2, (OUT_AT - T0) * 0.6 - startR);
var gap = Math.min(0.6, avail / Math.max(1, items.length));
items.forEach(function (it, i) {
  var r = startR + i * gap;
  var mk = it.querySelector("." + P + "mk"), path = it.querySelector("path");
  tl.fromTo(it, { opacity: 0, x: 80 }, { opacity: 1, x: 0, duration: dd(r, 0.45), ease: "power3.out" }, at(r));
  tl.fromTo(mk, { scale: 0, rotation: -90 }, { scale: 1, rotation: 0, duration: dd(r + 0.1, 0.4), ease: "back.out(2.6)" }, at(r + 0.1));
  if (path) tl.fromTo(path, { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: dd(r + 0.25, 0.3), ease: "power2.out" }, at(r + 0.25));
});
tl.to(panel, { opacity: 0, scale: 0.95, yPercent: -4, duration: OUT, ease: "power2.in" }, OUT_AT);`;
    return { html, css, script };
  },
});
