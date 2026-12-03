import { px, readableOn, withAlpha } from '../lib/css';
import { softShadow } from '../lib/effects';
import { icons, type IconName } from '../lib/icons';
import { anchorCss, type Position } from '../lib/layout';
import { defineMotion } from '../lib/motion';
import { param, POSITION_OPTIONS } from '../lib/params';
import { escapeHtml } from '../util';

const CTA_ICONS: Record<string, IconName | null> = { arrow: 'arrow', cart: 'cart', link: 'link', phone: 'phone', none: null };

/** Call to action: a pill button pops in, pulses and sends out ripples. */
export const ctaMotion = defineMotion({
  id: 'motion.cta',
  nameFa: 'دکمهٔ فراخوان',
  descriptionFa: 'دکمهٔ «همین حالا خرید کنید» که با جهش ظاهر می‌شود، می‌تپد و موج می‌فرستد؛ برای پایان ویدیوهای فروش.',
  tags: ['فراخوان', 'خرید', 'دکمه', 'لینک در بیو', 'فروش'],
  category: 'shop',
  defaultDuration: 4,
  params: [
    param.text('text', 'متن دکمه', 'همین حالا خرید کنید', { maxLength: 40 }),
    param.text('subText', 'متن کوچک زیر دکمه', 'لینک خرید در بیو', { maxLength: 50 }),
    param.select('icon', 'آیکون', 'cart', [
      { value: 'cart', labelFa: 'سبد خرید' },
      { value: 'arrow', labelFa: 'فلش' },
      { value: 'link', labelFa: 'لینک' },
      { value: 'phone', labelFa: 'تماس' },
      { value: 'none', labelFa: 'بدون آیکون' },
    ]),
    param.color('buttonColor', 'رنگ دکمه', '#FF2E63'),
    param.color('textColor', 'رنگ متن دکمه', '#FFFFFF'),
    param.color('subTextColor', 'رنگ متن کوچک', '#FFFFFF'),
    param.select('position', 'جایگاه', 'bottom', POSITION_OPTIONS),
    param.font(),
  ],
  build: ({ scope, frame, p, h, u }) => {
    const { s, c } = scope;
    const btn = p.color('buttonColor');
    const fs = h * 0.5;
    const iconName = CTA_ICONS[p.select('icon')] ?? null;
    const sub = p.text('subText');
    const html = `<div class="${c('anchor')}"><div class="${c('wrap')}">
<div class="${c('btnwrap')}">
<div class="${c('ring')}"></div><div class="${c('ring')}"></div>
<div class="${c('btn')}">${iconName ? `<span class="${c('ic')}">${icons[iconName]()}</span>` : ''}<span class="${c('label')}">${escapeHtml(p.text('text'))}</span></div>
</div>
${sub ? `<div class="${c('sub')}">${escapeHtml(sub)}</div>` : ''}
</div></div>`;
    const css = `${s('anchor')}{${anchorCss(frame, p.select<Position>('position'))}}
${s('wrap')}{display:flex;flex-direction:column;align-items:center;gap:${px(26 * u)};max-width:100%;}
${s('btnwrap')}{position:relative;max-width:100%;}
${s('ring')}{position:absolute;inset:0;border-radius:${px(fs)};border:${px(5 * u)} solid ${btn};opacity:0;}
${s('btn')}{position:relative;display:flex;align-items:center;gap:${px(fs * 0.34)};padding:${px(fs * 0.36)} ${px(fs * 0.8)} ${px(fs * 0.44)};border-radius:${px(fs)};background:linear-gradient(180deg, ${withAlpha('#ffffff', 0.18)}, ${withAlpha('#ffffff', 0)}) , ${btn};color:${p.color('textColor')};font-size:${px(fs)};font-weight:900;line-height:1.3;white-space:nowrap;box-shadow:0 ${px(18 * u)} ${px(44 * u)} ${withAlpha(btn, 0.55)}, inset 0 ${px(-6 * u)} 0 rgba(0, 0, 0, 0.18);}
${s('ic')}{display:inline-flex;width:${px(fs * 1.05)};height:${px(fs * 1.05)};}
${s('ic')} svg{width:100%;height:100%;}
${s('sub')}{font-size:${px(fs * 0.62)};font-weight:700;color:${p.color('subTextColor')};text-shadow:${softShadow(fs * 0.62, 0.7)};opacity:0;}`;
    const script = `
var btn = q("btn"), label = q("label"), ic = q("ic"), sub = q("sub"), rings = qa("ring");
tl.fromTo(btn, { scale: 0, rotation: -6 }, { scale: 1, rotation: 0, duration: dd(0, IN * 0.7), ease: "back.out(2.4)" }, at(0));
tl.fromTo(label, { opacity: 0, x: 30 }, { opacity: 1, x: 0, duration: dd(IN * 0.35, 0.4), ease: "power3.out" }, at(IN * 0.35));
if (ic) tl.fromTo(ic, { opacity: 0, scale: 0.3, rotation: -30 }, { opacity: 1, scale: 1, rotation: 0, duration: dd(IN * 0.45, 0.45), ease: "back.out(3)" }, at(IN * 0.45));
if (sub) tl.fromTo(sub, { opacity: 0, yPercent: -40 }, { opacity: 1, yPercent: 0, duration: dd(IN * 0.6, 0.4), ease: "power2.out" }, at(IN * 0.6));
var beat = 1.0, t = T0 + IN + 0.1, k = 0;
while (t + beat <= OUT_AT && k < 120) {
  tl.to(btn, { scale: 1.07, duration: 0.18, ease: "power2.out" }, t);
  tl.to(btn, { scale: 1, duration: 0.42, ease: "power2.inOut" }, t + 0.18);
  var r = rings[k % rings.length];
  if (r) tl.fromTo(r, { opacity: 0.7, scaleX: 1, scaleY: 1 }, { opacity: 0, scaleX: 1.25, scaleY: 1.7, duration: 0.9, ease: "power2.out", immediateRender: false }, t);
  if (ic) { tl.to(ic, { x: -10, duration: 0.15, ease: "power2.out" }, t); tl.to(ic, { x: 0, duration: 0.3, ease: "power2.inOut" }, t + 0.15); }
  t += beat; k++;
}
tl.to([btn, sub].filter(Boolean), { opacity: 0, scale: 0.8, duration: OUT, ease: "back.in(1.6)" }, OUT_AT);`;
    return { html, css, script };
  },
});
