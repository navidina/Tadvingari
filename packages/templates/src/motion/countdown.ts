import { px, withAlpha } from '../lib/css';
import { softShadow } from '../lib/effects';
import { defineMotion } from '../lib/motion';
import { param } from '../lib/params';
import { faDigits } from '../lib/text';
import { escapeHtml } from '../util';

const RING_R = 88;
const RING_C = 2 * Math.PI * RING_R;

/** Countdown: Persian digits count down inside a progress ring, then a final word bursts in. */
export const countdownMotion = defineMotion({
  id: 'motion.countdown',
  nameFa: 'شمارش معکوس',
  descriptionFa: 'شمارش معکوس با اعداد فارسی داخل حلقهٔ پیشرفت و یک کلمهٔ پایانی پرانرژی؛ برای شروع چالش، حراج یا رونمایی.',
  tags: ['شمارش معکوس', 'تایمر', 'رونمایی', 'چالش', 'شروع'],
  category: 'social',
  premium: true,
  defaultDuration: 4,
  params: [
    param.number('from', 'شروع شمارش از', 3, { min: 1, max: 10, step: 1 }),
    param.text('label', 'متن بالا', 'آماده‌اید؟', { maxLength: 30 }),
    param.text('endText', 'متن پایانی', 'شروع!', { maxLength: 20 }),
    param.color('ringColor', 'رنگ حلقه', '#22E06B'),
    param.color('textColor', 'رنگ اعداد', '#FFFFFF'),
    param.boolean('dim', 'تیره کردن پس‌زمینه', true),
    param.font(),
  ],
  inOut: [0.3, 0.35],
  build: ({ scope, frame, p, u, ctx }) => {
    const { s, c } = scope;
    const ring = p.color('ringColor');
    const text = p.color('textColor');
    const from = p.int('from');
    const size = Math.min(frame.safeWidth * 0.7, 520 * u, frame.height * 0.4);
    const label = p.text('label');
    const endText = p.text('endText');
    const endHold = Math.min(1, ctx.duration * 0.25);
    const step = Math.max(0.01, (ctx.duration - endHold - 0.15) / from);
    const nums = Array.from({ length: from }, (_, i) => from - i);
    const html = `${p.boolean('dim') ? `<div class="${c('dim')}"></div>` : ''}
<div class="${c('center')}">
${label ? `<div class="${c('label')}">${escapeHtml(label)}</div>` : ''}
<div class="${c('dial')}">
<svg class="${c('ring')}" viewBox="-100 -100 200 200" aria-hidden="true"><circle r="${RING_R}" fill="${withAlpha('#000000', 0.35)}" stroke="${withAlpha(text, 0.18)}" stroke-width="10"/><circle class="${c('arc')}" r="${RING_R}" fill="none" stroke="${ring}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${RING_C.toFixed(2)}" stroke-dashoffset="${RING_C.toFixed(2)}" transform="rotate(-90)"/></svg>
${nums.map((n) => `<div class="${c('num')}">${faDigits(n)}</div>`).join('')}
${endText ? `<div class="${c('end')}">${escapeHtml(endText)}</div>` : ''}
</div>
</div>`;
    const css = `${s('dim')}{position:absolute;inset:0;background:rgba(0, 0, 0, 0.45);opacity:0;}
${s('center')}{position:absolute;left:${px(frame.side)};right:${px(frame.side)};top:${px(frame.top)};bottom:${px(frame.bottom)};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${px(36 * u)};}
${s('label')}{font-size:${px(size * 0.13)};font-weight:800;color:${text};text-shadow:${softShadow(size * 0.13, 0.6)};opacity:0;}
${s('dial')}{position:relative;width:${px(size)};height:${px(size)};}
${s('ring')}{position:absolute;inset:0;width:100%;height:100%;filter:drop-shadow(0 0 ${px(14 * u)} ${withAlpha(ring, 0.6)});}
${s('num')},${s('end')}{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:${text};font-weight:900;opacity:0;text-shadow:${softShadow(size * 0.5, 0.5)};}
${s('num')}{font-size:${px(size * 0.52)};line-height:1;}
${s('end')}{font-size:${px(size * 0.24)};line-height:1.2;white-space:nowrap;color:${ring};text-shadow:0 0 ${px(20 * u)} ${withAlpha(ring, 0.7)}, ${softShadow(size * 0.24, 0.6)};}`;
    const script = `
var dim = q("dim"), label = q("label"), dial = q("dial"), arc = q("arc"), nums = qa("num"), end = q("end");
if (dim) tl.fromTo(dim, { opacity: 0 }, { opacity: 1, duration: dd(0, IN) }, at(0));
tl.fromTo(dial, { scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1, duration: dd(0, IN), ease: "back.out(2)" }, at(0));
if (label) tl.fromTo(label, { opacity: 0, yPercent: 40 }, { opacity: 1, yPercent: 0, duration: dd(0.1, 0.35), ease: "power3.out" }, at(0.1));
nums.forEach(function (el, i) {
  var t = T0 + 0.1 + i * V.step;
  tl.fromTo(el, { opacity: 0, scale: 1.8 }, { opacity: 1, scale: 1, duration: Math.min(0.3, V.step * 0.4), ease: "back.out(2.2)" }, t);
  tl.fromTo(arc, { strokeDashoffset: V.circ }, { strokeDashoffset: 0, duration: V.step * 0.95, ease: "none", immediateRender: i === 0 }, t);
  tl.to(el, { opacity: 0, scale: 0.5, duration: Math.min(0.15, V.step * 0.25), ease: "power2.in" }, t + V.step - Math.min(0.15, V.step * 0.25));
});
var tEnd = T0 + 0.1 + nums.length * V.step;
if (end) tl.fromTo(end, { opacity: 0, scale: 0.3 }, { opacity: 1, scale: 1, duration: dd(tEnd - T0, 0.35), ease: "back.out(3)" }, at(tEnd - T0));
tl.fromTo(dial, { scale: 1 }, { scale: 1.12, duration: dd(tEnd - T0, 0.2), ease: "power2.out", immediateRender: false }, at(tEnd - T0));
tl.to(arc, { strokeDashoffset: 0, duration: 0.01 }, at(tEnd - T0));
tl.to([dial, label].filter(Boolean), { opacity: 0, scale: 0.85, duration: OUT, ease: "power2.in" }, OUT_AT);
if (dim) tl.to(dim, { opacity: 0, duration: OUT }, OUT_AT);`;
    return { html, css, script, vars: { step: Number(step.toFixed(3)), circ: Number(RING_C.toFixed(2)) } };
  },
});
