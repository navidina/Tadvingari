import { mixColors, px, readableOn, withAlpha } from '../lib/css';
import { icons, starburstPoints } from '../lib/icons';
import { anchorCss, type Position } from '../lib/layout';
import { defineMotion, seededRandom } from '../lib/motion';
import { param, POSITION_OPTIONS } from '../lib/params';
import { faDigits } from '../lib/text';
import { escapeHtml } from '../util';

/** Discount badge: a spinning starburst with a counting percentage and twinkling sparkles. */
export const discountMotion = defineMotion({
  id: 'motion.discount-badge',
  nameFa: 'نشان تخفیف',
  descriptionFa: 'نشان ستاره‌ای چرخان با درصد تخفیف که از صفر شمرده می‌شود و ستاره‌های درخشان اطرافش.',
  tags: ['تخفیف', 'حراج', 'درصد', 'فروش ویژه', 'نشان'],
  category: 'shop',
  defaultDuration: 4,
  params: [
    param.number('percent', 'درصد تخفیف', 50, { min: 1, max: 99, step: 1, unit: '%' }),
    param.text('label', 'متن زیر درصد', 'تخفیف', { maxLength: 16 }),
    param.text('topText', 'متن بالای درصد', 'فقط امروز', { maxLength: 18 }),
    param.color('badgeColor', 'رنگ نشان', '#FFD400'),
    param.color('textColor', 'رنگ متن', '#141414'),
    param.select('position', 'جایگاه', 'center', POSITION_OPTIONS),
    param.font(),
  ],
  build: ({ scope, frame, p, u, ctx }) => {
    const { s, c } = scope;
    const color = p.color('badgeColor');
    const text = p.color('textColor');
    const percent = p.int('percent');
    const size = Math.min(frame.safeWidth * 0.78, 560 * u, frame.height * 0.42);
    const rnd = seededRandom(`${ctx.instanceId}:sparkles`);
    const sparkles = Array.from({ length: 7 }, (_, i) => {
      const a = (i / 7) * Math.PI * 2 + rnd() * 0.5;
      const r = 0.55 + rnd() * 0.12;
      return { x: 50 + Math.cos(a) * r * 100, y: 50 + Math.sin(a) * r * 100, s: 0.6 + rnd() * 0.7 };
    });
    const topText = p.text('topText');
    const label = p.text('label');
    const html = `<div class="${c('anchor')}"><div class="${c('badge')}">
<svg class="${c('burst')}" viewBox="-110 -110 220 220" aria-hidden="true"><polygon points="${starburstPoints(22, 104, 90)}" fill="${color}"/><circle r="78" fill="none" stroke="${withAlpha(text, 0.22)}" stroke-width="2.5" stroke-dasharray="6 7"/></svg>
${sparkles.map((sp) => `<span class="${c('spk')}" style="left:${sp.x.toFixed(1)}%;top:${sp.y.toFixed(1)}%;width:${px(size * 0.09 * sp.s)};height:${px(size * 0.09 * sp.s)}">${icons.sparkle()}</span>`).join('')}
<div class="${c('txt')}">
${topText ? `<div class="${c('top')}">${escapeHtml(topText)}</div>` : ''}
<div class="${c('pct')}"><span class="${c('num')}">${faDigits(percent)}</span><span class="${c('sign')}">٪</span></div>
${label ? `<div class="${c('label')}">${escapeHtml(label)}</div>` : ''}
</div>
</div></div>`;
    const css = `${s('anchor')}{${anchorCss(frame, p.select<Position>('position'))}}
${s('badge')}{position:relative;width:${px(size)};height:${px(size)};filter:drop-shadow(0 ${px(18 * u)} ${px(30 * u)} rgba(0, 0, 0, 0.35));}
${s('burst')}{position:absolute;inset:0;width:100%;height:100%;}
${s('spk')}{position:absolute;margin:-${px(size * 0.045)} 0 0 -${px(size * 0.045)};color:${mixColors(color, '#ffffff', 0.55)};opacity:0;}
${s('spk')} svg{width:100%;height:100%;}
${s('txt')}{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;color:${text};text-align:center;}
${s('top')}{font-size:${px(size * 0.085)};font-weight:800;line-height:1.3;color:${readableOn(text)};background:${text};padding:0 ${px(size * 0.05)};border-radius:${px(size * 0.05)};transform:rotate(-4deg);}
${s('pct')}{display:block;line-height:1.1;font-weight:900;white-space:nowrap;}
${s('num')}{font-size:${px(size * 0.3)};}
${s('sign')}{font-size:${px(size * 0.17)};margin-inline-start:${px(size * 0.01)};}
${s('label')}{font-size:${px(size * 0.11)};font-weight:900;line-height:1.2;}`;
    const script = `
var badge = q("badge"), burst = q("burst"), num = q("num"), top = q("top"), label = q("label"), spk = qa("spk");
tl.fromTo(badge, { scale: 0, rotation: -200 }, { scale: 1, rotation: 0, duration: dd(0, IN * 0.85), ease: "back.out(1.5)" }, at(0));
var o = { v: 0 };
num.textContent = fa(0);
tl.to(o, { v: V.percent, duration: dd(IN * 0.3, 0.8), ease: "power2.out", onUpdate: function () { num.textContent = fa(o.v); } }, at(IN * 0.3));
if (top) tl.fromTo(top, { scale: 0 }, { scale: 1, duration: dd(IN * 0.6, 0.35), ease: "back.out(3)" }, at(IN * 0.6));
if (label) tl.fromTo(label, { opacity: 0, yPercent: 40 }, { opacity: 1, yPercent: 0, duration: dd(IN * 0.6, 0.35), ease: "power3.out" }, at(IN * 0.6));
tl.fromTo(burst, { rotation: 0 }, { rotation: Math.max(10, (OUT_AT - T0) * 14), duration: Math.max(0.01, END - T0), ease: "none" }, T0);
spk.forEach(function (el, i) {
  var t = T0 + IN * 0.5 + i * 0.17;
  while (t + 0.6 <= OUT_AT) {
    tl.fromTo(el, { opacity: 0, scale: 0.2, rotation: 0 }, { opacity: 1, scale: 1, rotation: 45, duration: 0.3, ease: "power2.out", immediateRender: false }, t);
    tl.to(el, { opacity: 0, scale: 0.3, duration: 0.3, ease: "power2.in" }, t + 0.3);
    t += 1.3;
  }
});
var w = T0 + IN + 0.4;
while (w + 0.5 <= OUT_AT) {
  tl.to(badge, { scale: 1.07, duration: 0.18, ease: "power2.out" }, w);
  tl.to(badge, { scale: 1, duration: 0.32, ease: "elastic.out(1, 0.5)" }, w + 0.18);
  w += 1.4;
}
tl.to(badge, { scale: 0, rotation: 120, duration: OUT, ease: "back.in(1.5)" }, OUT_AT);`;
    return { html, css, script, vars: { percent } };
  },
});
