import { mixColors, px, readableOn, withAlpha } from '../lib/css';
import { icons, type IconName } from '../lib/icons';
import { anchorCss, type Position } from '../lib/layout';
import { defineMotion, seededRandom } from '../lib/motion';
import { param, POSITION_OPTIONS } from '../lib/params';
import { firstLetter } from '../lib/text';
import { escapeHtml } from '../util';

const PLATFORM_ICON: Record<string, IconName> = {
  instagram: 'camera',
  youtube: 'play',
  aparat: 'play',
  telegram: 'plane',
  other: 'user',
};

/** Follow / subscribe CTA: profile card, a hand taps the button, it flips to "followed", hearts fly. */
export const followMotion = defineMotion({
  id: 'motion.follow-cta',
  nameFa: 'دعوت به دنبال‌کردن',
  descriptionFa: 'کارت صفحه با دکمهٔ «دنبال کنید»؛ دست روی دکمه می‌زند، دکمه به «دنبال شد» تغییر می‌کند و قلب‌ها بالا می‌روند. برای اینستاگرام، یوتیوب، آپارات و تلگرام.',
  tags: ['فالو', 'سابسکرایب', 'دنبال کردن', 'عضویت', 'شبکه اجتماعی'],
  category: 'social',
  defaultDuration: 4,
  params: [
    param.text('name', 'نام صفحه', 'تدوین‌گر', { maxLength: 40 }),
    param.text('handle', 'آیدی', '@your.page', { maxLength: 40 }),
    param.text('buttonText', 'متن دکمه', 'دنبال کنید', { maxLength: 20 }),
    param.text('doneText', 'متن پس از کلیک', 'دنبال شد', { maxLength: 20 }),
    param.select('platform', 'شبکه', 'instagram', [
      { value: 'instagram', labelFa: 'اینستاگرام' },
      { value: 'youtube', labelFa: 'یوتیوب' },
      { value: 'aparat', labelFa: 'آپارات' },
      { value: 'telegram', labelFa: 'تلگرام' },
      { value: 'other', labelFa: 'سایر' },
    ]),
    param.image('avatar', 'تصویر پروفایل'),
    param.color('accentColor', 'رنگ دکمه', '#E1306C'),
    param.color('cardColor', 'رنگ کارت', '#FFFFFF'),
    param.select('position', 'جایگاه', 'bottom', POSITION_OPTIONS),
    param.font(),
  ],
  inOut: [0.8, 0.45],
  build: ({ scope, frame, p, h, u, ctx }) => {
    const { s, c } = scope;
    const accent = p.color('accentColor');
    const card = p.color('cardColor');
    const ink = readableOn(card);
    const fs = h * 0.46;
    const avatarId = p.image('avatar');
    const avatarSrc = avatarId ? ctx.resolveAsset(avatarId) : null;
    const name = p.text('name');
    const icon = icons[PLATFORM_ICON[p.select('platform')] ?? 'user'];
    const rnd = seededRandom(`${ctx.instanceId}:hearts`);
    const hearts = Array.from({ length: 6 }, () => ({ x: Math.round((rnd() - 0.5) * 160), r: Math.round((rnd() - 0.5) * 50), s: 0.7 + rnd() * 0.7, d: rnd() * 0.25 }));
    const doneBg = mixColors(card, ink, 0.1);
    const html = `<div class="${c('anchor')}"><div class="${c('card')}">
<div class="${c('avatar')}">${avatarSrc ? `<img src="${escapeHtml(avatarSrc)}" alt="">` : `<span>${escapeHtml(firstLetter(name) || '★')}</span>`}<i class="${c('pf')}">${icon()}</i></div>
<div class="${c('info')}"><div class="${c('name')}">${escapeHtml(name)}</div><div class="${c('handle')}" dir="ltr">${escapeHtml(p.text('handle'))}</div></div>
<div class="${c('btn')}"><span class="${c('l1')}">${escapeHtml(p.text('buttonText'))}</span><span class="${c('l2')}">${icons.check()}${escapeHtml(p.text('doneText'))}</span>
${hearts.map((hh) => `<i class="${c('heart')}" data-x="${hh.x}" data-r="${hh.r}" data-s="${hh.s.toFixed(2)}" data-d="${hh.d.toFixed(2)}">${icons.heart()}</i>`).join('')}
<i class="${c('hand')}">${icons.hand()}</i>
</div>
</div></div>`;
    const css = `${s('anchor')}{${anchorCss(frame, p.select<Position>('position'))}}
${s('card')}{display:flex;align-items:center;gap:${px(fs * 0.6)};max-width:100%;padding:${px(fs * 0.55)} ${px(fs * 0.6)};background:${card};border-radius:${px(fs * 1.4)};box-shadow:0 ${px(24 * u)} ${px(60 * u)} rgba(0, 0, 0, 0.35);}
${s('avatar')}{position:relative;flex:none;width:${px(fs * 2.4)};height:${px(fs * 2.4)};border-radius:50%;background:linear-gradient(135deg, #FDBA2C, ${accent} 55%, #7C3AED);padding:${px(fs * 0.12)};}
${s('avatar')} img,${s('avatar')} span{width:100%;height:100%;border-radius:50%;border:${px(fs * 0.1)} solid ${card};object-fit:cover;display:flex;align-items:center;justify-content:center;font-size:${px(fs * 1.1)};font-weight:900;color:#ffffff;background:linear-gradient(135deg, ${accent}, #7C3AED);}
${s('pf')}{position:absolute;left:${px(-fs * 0.1)};bottom:${px(-fs * 0.1)};width:${px(fs * 0.95)};height:${px(fs * 0.95)};border-radius:50%;background:${card};color:${accent};display:flex;align-items:center;justify-content:center;box-shadow:0 ${px(4 * u)} ${px(10 * u)} rgba(0, 0, 0, 0.25);}
${s('pf')} svg{width:64%;height:64%;}
${s('info')}{display:flex;flex-direction:column;min-width:0;flex:1;}
${s('name')}{font-size:${px(fs)};font-weight:900;line-height:1.4;color:${ink};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
${s('handle')}{font-size:${px(fs * 0.7)};font-weight:500;line-height:1.4;color:${withAlpha(ink, 0.55)};text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
${s('btn')}{position:relative;flex:none;display:grid;padding:${px(fs * 0.3)} ${px(fs * 0.7)} ${px(fs * 0.36)};border-radius:${px(fs * 0.7)};background:${accent};color:${readableOn(accent)};font-size:${px(fs * 0.85)};font-weight:800;line-height:1.3;white-space:nowrap;}
${s('l1')},${s('l2')}{grid-area:1/1;display:flex;align-items:center;justify-content:center;gap:${px(fs * 0.2)};}
${s('l2')}{color:${ink};opacity:0;}
${s('l2')} svg{width:${px(fs * 0.8)};height:${px(fs * 0.8)};}
${s('heart')}{position:absolute;left:50%;top:0;width:${px(fs * 0.9)};height:${px(fs * 0.9)};margin-left:${px(-fs * 0.45)};color:${accent};opacity:0;}
${s('heart')} svg{width:100%;height:100%;}
${s('hand')}{position:absolute;left:55%;top:60%;width:${px(fs * 1.9)};height:${px(fs * 1.9)};opacity:0;filter:drop-shadow(0 ${px(6 * u)} ${px(10 * u)} rgba(0, 0, 0, 0.35));}
${s('hand')} svg{width:100%;height:100%;}`;
    const script = `
var card = q("card"), btn = q("btn"), l1 = q("l1"), l2 = q("l2"), hand = q("hand"), hearts = qa("heart"), avatar = q("avatar");
tl.fromTo(card, { opacity: 0, yPercent: 60, scale: 0.9 }, { opacity: 1, yPercent: 0, scale: 1, duration: dd(0, IN), ease: "back.out(1.6)" }, at(0));
tl.fromTo(avatar, { scale: 0.4, rotation: -30 }, { scale: 1, rotation: 0, duration: dd(IN * 0.4, 0.5), ease: "back.out(2.5)" }, at(IN * 0.4));
var avail = OUT_AT - T0 - IN;
var click = IN + Math.min(0.9, Math.max(0.2, avail * 0.35));
tl.fromTo(hand, { opacity: 0, x: 90, y: 120, rotation: 15 }, { opacity: 1, x: 0, y: 0, rotation: 0, duration: dd(click - 0.5, 0.45), ease: "power3.out" }, at(click - 0.5));
tl.to(hand, { scale: 0.82, duration: dd(click - 0.05, 0.1), ease: "power2.in" }, at(click - 0.05));
tl.to(hand, { scale: 1, duration: dd(click + 0.05, 0.15), ease: "power2.out" }, at(click + 0.05));
tl.to(btn, { scale: 0.9, duration: dd(click - 0.05, 0.1) }, at(click - 0.05));
tl.to(btn, { scale: 1, backgroundColor: V.doneBg, duration: dd(click + 0.05, 0.35), ease: "back.out(3)" }, at(click + 0.05));
tl.to(l1, { opacity: 0, yPercent: -60, duration: dd(click, 0.2) }, at(click));
tl.fromTo(l2, { opacity: 0, yPercent: 60 }, { opacity: 1, yPercent: 0, duration: dd(click + 0.05, 0.3), ease: "back.out(2)" }, at(click + 0.05));
tl.to(hand, { opacity: 0, x: 60, y: 80, duration: dd(click + 0.35, 0.35), ease: "power2.in" }, at(click + 0.35));
hearts.forEach(function (hEl) {
  var r = click + 0.05 + parseFloat(hEl.getAttribute("data-d"));
  var d = dd(r, 1.1);
  tl.fromTo(hEl, { opacity: 0, x: 0, y: 0, scale: 0.3, rotation: 0 },
    { opacity: 1, x: parseFloat(hEl.getAttribute("data-x")), y: -220, scale: parseFloat(hEl.getAttribute("data-s")), rotation: parseFloat(hEl.getAttribute("data-r")), duration: d, ease: "power2.out" }, at(r));
  tl.to(hEl, { opacity: 0, duration: Math.max(0.01, d * 0.4) }, at(r) + d * 0.6);
});
tl.to(card, { opacity: 0, yPercent: 40, duration: OUT, ease: "power2.in" }, OUT_AT);`;
    return { html, css, script, vars: { doneBg } };
  },
});
