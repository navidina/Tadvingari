import { px } from '../lib/css';
import { defineMotion } from '../lib/motion';
import { param } from '../lib/params';
import { escapeHtml } from '../util';

/** Lower third: name and role bars wipe in from the side with an accent block. */
export const lowerThirdMotion = defineMotion({
  id: 'motion.lower-third',
  nameFa: 'معرفی (نوار پایین)',
  descriptionFa: 'نوار معرفی نام و سمت که از کنار قاب با یک بلوک رنگی وارد می‌شود؛ برای مصاحبه، معرفی مدرس یا مدیر.',
  tags: ['معرفی', 'نام', 'سمت', 'لوئر ترد', 'مصاحبه'],
  category: 'business',
  defaultDuration: 5,
  params: [
    param.text('name', 'نام', 'سارا محمدی', { maxLength: 40 }),
    param.text('role', 'سمت یا توضیح', 'مدیر فروش فروشگاه', { maxLength: 60 }),
    param.color('accentColor', 'رنگ تأکید', '#7C3AED'),
    param.color('barColor', 'رنگ نوار نام', '#FFFFFF'),
    param.color('nameColor', 'رنگ نام', '#121218'),
    param.color('roleColor', 'رنگ متن سمت', '#FFFFFF'),
    param.select('align', 'سمت قرارگیری', 'right', [
      { value: 'right', labelFa: 'راست' },
      { value: 'left', labelFa: 'چپ' },
    ]),
    param.font(),
  ],
  inOut: [1, 0.5],
  build: ({ scope, frame, p, h, u }) => {
    const { s, c } = scope;
    const right = p.select('align') === 'right';
    const accent = p.color('accentColor');
    const fs = h * 0.56;
    const role = p.text('role');
    const origin = right ? '100% 50%' : '0% 50%';
    const html = `<div class="${c('wrap')}">
<div class="${c('block')}"></div>
<div class="${c('col')}">
<div class="${c('bar')} ${c('nb')}"><i class="${c('bg')}"></i><span class="${c('txt')} ${c('name')}">${escapeHtml(p.text('name'))}</span></div>
${role ? `<div class="${c('bar')} ${c('rb')}"><i class="${c('bg')}"></i><span class="${c('txt')} ${c('role')}">${escapeHtml(role)}</span></div>` : ''}
</div>
</div>`;
    const css = `${s('wrap')}{position:absolute;${right ? 'right' : 'left'}:${px(frame.side)};bottom:${px(frame.bottom)};display:flex;flex-direction:${right ? 'row' : 'row-reverse'};align-items:stretch;gap:${px(12 * u)};max-width:${px(frame.safeWidth)};direction:ltr;}
${s('block')}{width:${px(16 * u)};border-radius:${px(8 * u)};background:${accent};transform-origin:50% 100%;order:${right ? 2 : 0};}
${s('col')}{display:flex;flex-direction:column;align-items:${right ? 'flex-end' : 'flex-start'};gap:${px(8 * u)};direction:rtl;order:1;min-width:0;}
${s('bar')}{position:relative;display:inline-flex;max-width:100%;}
${s('bg')}{position:absolute;inset:0;border-radius:${px(10 * u)};transform-origin:${origin};}
${s('nb')} ${s('bg')}{background:${p.color('barColor')};box-shadow:0 ${px(12 * u)} ${px(30 * u)} rgba(0, 0, 0, 0.3);}
${s('rb')} ${s('bg')}{background:${accent};}
${s('txt')}{position:relative;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
${s('name')}{font-size:${px(fs)};font-weight:900;line-height:1.45;color:${p.color('nameColor')};padding:${px(fs * 0.12)} ${px(fs * 0.5)} ${px(fs * 0.16)};}
${s('role')}{font-size:${px(fs * 0.6)};font-weight:600;line-height:1.5;color:${p.color('roleColor')};padding:${px(fs * 0.08)} ${px(fs * 0.5)} ${px(fs * 0.12)};}`;
    const script = `
var block = q("block"), bgs = qa("bg"), txts = qa("txt");
var dir = V.right ? 1 : -1;
tl.fromTo(block, { scaleY: 0 }, { scaleY: 1, duration: dd(0, IN * 0.35), ease: "power3.out" }, at(0));
bgs.forEach(function (bg, i) {
  tl.fromTo(bg, { scaleX: 0 }, { scaleX: 1, duration: dd(IN * 0.2 + i * 0.12, IN * 0.55), ease: "power4.out" }, at(IN * 0.2 + i * 0.12));
});
txts.forEach(function (t, i) {
  tl.fromTo(t, { opacity: 0, x: 40 * dir }, { opacity: 1, x: 0, duration: dd(IN * 0.45 + i * 0.12, IN * 0.5), ease: "power3.out" }, at(IN * 0.45 + i * 0.12));
});
tl.to(txts, { opacity: 0, x: -20 * dir, duration: OUT * 0.6, ease: "power2.in" }, OUT_AT);
tl.to(bgs, { scaleX: 0, transformOrigin: V.right ? "0% 50%" : "100% 50%", duration: OUT * 0.8, ease: "power3.in" }, OUT_AT + OUT * 0.2);
tl.to(block, { scaleY: 0, transformOrigin: "50% 0%", duration: OUT * 0.5, ease: "power2.in" }, OUT_AT + OUT * 0.5);`;
    return { html, css, script, vars: { right } };
  },
});
