import { px, readableOn, withAlpha } from '../lib/css';
import { anchorCss, type Position } from '../lib/layout';
import { defineMotion } from '../lib/motion';
import { param, POSITION_OPTIONS } from '../lib/params';
import { escapeHtml } from '../util';
import { formatPrice, parsePrice } from '../lib/text';

/** Price tag: product card, old price struck through, new price counts down in Persian digits. */
export const priceMotion = defineMotion({
  id: 'motion.price-tag',
  nameFa: 'برچسب قیمت',
  descriptionFa: 'کارت قیمت محصول با قیمت قبلی خط‌خورده و قیمت جدید که با شمارش معکوس به رقم نهایی می‌رسد؛ مخصوص فروشگاه‌های اینستاگرامی.',
  tags: ['قیمت', 'حراج', 'فروشگاه', 'تخفیف', 'محصول'],
  category: 'shop',
  defaultDuration: 5,
  params: [
    param.text('productName', 'نام محصول', 'کفش اسپرت مردانه', { maxLength: 50 }),
    param.text('oldPrice', 'قیمت قبلی', '۱۲۵۰۰۰۰', { maxLength: 20, helpFa: 'خالی بگذارید تا نمایش داده نشود' }),
    param.text('newPrice', 'قیمت جدید', '۸۹۰۰۰۰', { maxLength: 20 }),
    param.select('currency', 'واحد پول', 'تومان', [
      { value: 'تومان', labelFa: 'تومان' },
      { value: 'ریال', labelFa: 'ریال' },
      { value: '', labelFa: 'بدون واحد' },
    ]),
    param.text('badge', 'برچسب', 'حراج ویژه', { maxLength: 24 }),
    param.color('cardColor', 'رنگ کارت', '#FFFFFF'),
    param.color('accentColor', 'رنگ قیمت و برچسب', '#FF2E63'),
    param.color('textColor', 'رنگ نام محصول', '#15151C'),
    param.select('position', 'جایگاه', 'bottom', POSITION_OPTIONS),
    param.font(),
  ],
  build: ({ scope, frame, p, h, u }) => {
    const { s, c } = scope;
    const accent = p.color('accentColor');
    const card = p.color('cardColor');
    const oldRaw = p.text('oldPrice');
    const newRaw = p.text('newPrice');
    const newN = parsePrice(newRaw);
    const oldN = parsePrice(oldRaw);
    // Count from the old price down (or from 0 up) when both are plain numbers.
    const from = newN === null ? null : oldN !== null && oldN > newN ? oldN : 0;
    const currency = p.select('currency');
    const badge = p.text('badge');
    const name = p.text('productName');
    const fs = h * 0.95;
    const html = `<div class="${c('anchor')}"><div class="${c('card')}">
<div class="${c('shine')}"></div>
${badge ? `<div class="${c('badge')}">${escapeHtml(badge)}</div>` : ''}
${name ? `<div class="${c('name')}">${escapeHtml(name)}</div>` : ''}
${oldRaw ? `<div class="${c('old')}"><span>${escapeHtml(formatPrice(oldRaw))}</span><i class="${c('strike')}"></i></div>` : ''}
<div class="${c('new')}"><span class="${c('num')}">${escapeHtml(formatPrice(newRaw))}</span>${currency ? `<span class="${c('cur')}">${escapeHtml(currency)}</span>` : ''}</div>
</div></div>`;
    const css = `${s('anchor')}{${anchorCss(frame, p.select<Position>('position'))}}
${s('card')}{position:relative;overflow:hidden;display:flex;flex-direction:column;align-items:center;gap:${px(10 * u)};min-width:${px(Math.min(frame.safeWidth, 560 * u))};max-width:100%;padding:${px(36 * u)} ${px(56 * u)} ${px(34 * u)};background:${card};border-radius:${px(44 * u)};box-shadow:0 ${px(24 * u)} ${px(60 * u)} rgba(0, 0, 0, 0.35), 0 0 0 ${px(6 * u)} ${withAlpha(accent, 0.25)};text-align:center;}
${s('shine')}{position:absolute;inset:0;background:linear-gradient(105deg, rgba(255, 255, 255, 0) 38%, rgba(255, 255, 255, 0.6) 50%, rgba(255, 255, 255, 0) 62%);opacity:0;}
${s('badge')}{font-size:${px(fs * 0.32)};font-weight:800;line-height:1.6;color:${readableOn(accent)};background:${accent};padding:0 ${px(fs * 0.3)};border-radius:${px(fs * 0.3)};}
${s('name')}{font-size:${px(fs * 0.42)};font-weight:700;line-height:1.5;color:${p.color('textColor')};}
${s('old')}{position:relative;display:inline-block;font-size:${px(fs * 0.4)};font-weight:600;line-height:1.4;color:${withAlpha(p.color('textColor'), 0.5)};}
${s('strike')}{position:absolute;left:-6%;right:-6%;top:50%;height:${px(Math.max(2, fs * 0.05))};margin-top:-${px(Math.max(1, fs * 0.025))};background:${accent};border-radius:${px(fs * 0.03)};transform-origin:100% 50%;}
${s('new')}{display:flex;align-items:baseline;gap:${px(fs * 0.14)};color:${accent};line-height:1.25;}
${s('num')}{font-size:${px(fs)};font-weight:900;}
${s('cur')}{font-size:${px(fs * 0.38)};font-weight:800;}`;
    const script = `
var card = q("card"), badge = q("badge"), name = q("name"), old = q("old"), strike = q("strike"), num = q("num"), cur = q("cur"), shine = q("shine");
tl.fromTo(card, { opacity: 0, yPercent: 35, scale: 0.85 }, { opacity: 1, yPercent: 0, scale: 1, duration: dd(0, IN * 0.6), ease: "back.out(1.6)" }, at(0));
if (badge) tl.fromTo(badge, { scale: 0, rotation: -14 }, { scale: 1, rotation: -3, duration: dd(IN * 0.3, 0.45), ease: "back.out(3)" }, at(IN * 0.3));
if (name) tl.fromTo(name, { opacity: 0, yPercent: 40 }, { opacity: 1, yPercent: 0, duration: dd(IN * 0.35, 0.4), ease: "power3.out" }, at(IN * 0.35));
if (old) tl.fromTo(old, { opacity: 0 }, { opacity: 1, duration: dd(IN * 0.45, 0.3) }, at(IN * 0.45));
if (strike) tl.fromTo(strike, { scaleX: 0 }, { scaleX: 1, duration: dd(IN * 0.75, 0.3), ease: "power2.inOut" }, at(IN * 0.75));
var countAt = IN * 0.8, countDur = Math.min(0.9, Math.max(0.3, (OUT_AT - T0 - countAt) * 0.45));
if (V.from !== null && V.to !== null) {
  var o = { v: V.from };
  num.textContent = fa(V.from);
  tl.to(o, { v: V.to, duration: dd(countAt, countDur), ease: "power2.out", onUpdate: function () { num.textContent = fa(o.v); } }, at(countAt));
}
tl.fromTo([num, cur].filter(Boolean), { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: dd(countAt, 0.35), ease: "back.out(2.5)" }, at(countAt));
tl.to(num, { scale: 1.1, duration: dd(countAt + countDur, 0.15), ease: "power2.out" }, at(countAt + countDur));
tl.to(num, { scale: 1, duration: dd(countAt + countDur + 0.15, 0.3), ease: "elastic.out(1, 0.4)" }, at(countAt + countDur + 0.15));
var shineAt = countAt + countDur + 0.2;
if (OUT_AT - T0 - shineAt > 0.65) {
  tl.fromTo(shine, { xPercent: -100, opacity: 1 }, { xPercent: 100, duration: 0.6, ease: "power1.inOut" }, T0 + shineAt);
}
tl.to(card, { opacity: 0, scale: 0.9, yPercent: 15, duration: OUT, ease: "power2.in" }, OUT_AT);`;
    return { html, css, script, vars: { from, to: newN } };
  },
});
