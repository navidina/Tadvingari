import { toEnglishDigits } from '@tadvingari/shared';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize, formatPercent } from '../kit/format';
import { backdrop, centerStack, particles, words } from '../kit/fx';
import { color, num, text } from '../kit/params';
import { defineScene } from '../kit/scene';
import { escapeHtml } from '../../util';

/** Discount code coupon: a ticket with notches, the code typed letter by letter. */
export const shopDiscountCode = defineScene({
  meta: {
    id: 'scene.shop-discount-code',
    category: 'shop',
    nameFa: 'کد تخفیف',
    descriptionFa: 'کوپن کد تخفیف با تایپ حرف‌به‌حرف کد، درصد تخفیف و تاریخ انقضا؛ مناسب استوری فروشگاه.',
    tags: ['کد تخفیف', 'کوپن', 'تخفیف', 'فروشگاه', 'استوری', 'حراج', 'مشتری', 'هدیه'],
    premium: false,
    defaultDuration: 6,
  },
  params: [
    text('title', 'عنوان', 'هدیهٔ ویژهٔ شما', 30),
    num('discount', 'درصد تخفیف', 25, 1, 95, { unit: '٪' }),
    text('code', 'کد تخفیف', 'TADV25', 16, { helpFa: 'حروف انگلیسی و عدد' }),
    text('note', 'توضیح', 'برای اولین خرید از سایت', 50),
    text('expiry', 'مهلت', 'معتبر تا پایان هفته', 30),
    color('bg', 'رنگ پس‌زمینه', '#ffb703'),
    color('ticket', 'رنگ کوپن', '#023047'),
    color('accent', 'رنگ تأکید', '#fb5607'),
  ],
  swatch: ['#ffb703', '#023047', '#fb5607', '#ffffff'],
  brandColors: { ticket: 0, accent: 1 },
  build(b) {
    const bg = b.color('bg');
    const ticket = b.color('ticket');
    const accent = b.color('accent');
    const tfg = b.on(ticket);
    const { W, H } = b.f;
    // Codes are typed in Latin; keep ASCII digits for copy-ability.
    const code = toEnglishDigits(String(b.raw('code') ?? '')).replace(/[^A-Za-z0-9\-_]/g, '').toUpperCase().slice(0, 16);
    const pct = formatPercent(b.num('discount'));
    const title = b.text('title');
    const tw = b.by({ portrait: 900, square: 860, landscape: 1300 });
    const th = b.by({ portrait: 980, square: 640, landscape: 620 });
    const tx = (W - tw) / 2;
    const ty = b.by({ portrait: 560, square: 300, landscape: 300 });
    const stub = b.f.landscape ? tw * 0.3 : 0;
    const titleSize = fitFontSize(title, { boxWidth: W - 160, max: b.by({ portrait: 120, square: 84, landscape: 96 }), min: 50, maxLines: 1 });
    const codeSize = Math.min(b.by({ portrait: 120, square: 100, landscape: 90 }), ((b.f.landscape ? stub : tw) * 0.72) / Math.max(4, code.length * 0.68));

    b.add(backdrop(b, 'bg', `linear-gradient(160deg,${lighten(bg, 0.2)},${bg} 50%,${darken(bg, 0.15)})`));
    b.add(
      backdrop(b, 'stripes', `repeating-linear-gradient(-45deg,${alpha('#ffffff', 0.12)} 0 ${b.u(40)},transparent ${b.u(40)} ${b.u(80)})`),
    );
    b.style(
      `.${b.c('title')}{position:absolute;left:0;width:100%;top:${b.u(b.by({ portrait: 260, square: 90, landscape: 90 }))};text-align:center;font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};color:${ticket};z-index:3}`,
    );
    b.add(`<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.2, reveal: 'pop', stagger: 0.1 })}</div>`);

    // Ticket: notched with radial-gradient masks.
    const notch = b.px(46);
    const mask = b.f.landscape
      ? `radial-gradient(circle ${notch}px at ${b.px(tw - stub)}px 0,#0000 98%,#000) top/100% 51% no-repeat,radial-gradient(circle ${notch}px at ${b.px(tw - stub)}px 100%,#0000 98%,#000) bottom/100% 51% no-repeat`
      : `radial-gradient(circle ${notch}px at 0 ${b.px(th * 0.62)}px,#0000 98%,#000) left/51% 100% no-repeat,radial-gradient(circle ${notch}px at 100% ${b.px(th * 0.62)}px,#0000 98%,#000) right/51% 100% no-repeat`;
    b.style(
      `.${b.c('ticket')}{position:absolute;left:${b.u(tx)};top:${b.u(ty)};width:${b.u(tw)};height:${b.u(th)};z-index:4;filter:drop-shadow(0 ${b.u(30)} ${b.u(40)} ${alpha(darken(bg, 0.6), 0.4)})}` +
        `.${b.c('tin')}{position:absolute;inset:0;background:${ticket};border-radius:${b.u(40)};-webkit-mask:${mask};mask:${mask}}` +
        `.${b.c('perf')}{position:absolute;${
          b.f.landscape
            ? `left:${b.u(tw - stub - 2)};top:${b.u(50)};height:${b.u(th - 100)};width:0;border-left:${b.u(5)} dashed ${alpha(tfg, 0.35)}`
            : `top:${b.u(th * 0.62 - 2)};left:${b.u(60)};width:${b.u(tw - 120)};height:0;border-top:${b.u(5)} dashed ${alpha(tfg, 0.35)}`
        }}`,
    );
    centerStack(b, 'main', 0, 0, b.f.landscape ? tw - stub : tw, b.f.landscape ? th : th * 0.62, { gap: 10 });
    centerStack(b, 'stubc', b.f.landscape ? tw - stub : 0, b.f.landscape ? 0 : th * 0.62, b.f.landscape ? stub : tw, b.f.landscape ? th : th * 0.38, { gap: 8 });
    b.style(
      `.${b.c('pct')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(b.by({ portrait: 220, square: 150, landscape: 180 }))};line-height:1;color:${accent}}` +
        `.${b.c('pctl')}{font-size:${b.u(b.by({ portrait: 52, square: 38, landscape: 44 }))};font-weight:700;color:${tfg}}` +
        `.${b.c('codebox')}{direction:ltr;display:flex;gap:${b.u(codeSize * 0.06)};font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:800;font-size:${b.u(codeSize)};color:${tfg};` +
        `border:${b.u(5)} dashed ${alpha(accent, 0.9)};border-radius:${b.u(22)};padding:${b.u(10)} ${b.u(30)};background:${alpha(tfg, 0.06)}}` +
        `.${b.c('ch')}{display:inline-block}` +
        `.${b.c('caret')}{display:inline-block;width:${b.u(codeSize * 0.08)};background:${accent};margin-left:${b.u(6)}}` +
        `.${b.c('note')}{font-size:${b.u(b.by({ portrait: 42, square: 30, landscape: 34 }))};font-weight:500;color:${alpha(tfg, 0.8)}}` +
        `.${b.c('exp')}{font-size:${b.u(b.by({ portrait: 40, square: 30, landscape: 34 }))};font-weight:700;color:${accent}}`,
    );
    const chars = [...code].map((ch) => `<span class="${b.c('ch')}">${escapeHtml(ch)}</span>`).join('');
    const note = b.text('note');
    const expiry = b.text('expiry');
    b.add(
      `<div class="${b.c('ticket')}"><div class="${b.c('tin')}"></div><div class="${b.c('perf')}"></div>` +
        `<div class="${b.c('main')}">${pct ? `<div class="${b.c('pct')}">${pct}</div><div class="${b.c('pctl')}">تخفیف</div>` : ''}${note ? `<div class="${b.c('note')}">${b.t('note')}</div>` : ''}</div>` +
        `<div class="${b.c('stubc')}">${code ? `<div class="${b.c('codebox')}">${chars}<span class="${b.c('caret')}"></span></div>` : ''}${expiry ? `<div class="${b.c('exp')}">${b.t('expiry')}</div>` : ''}</div>` +
        `</div>`,
    );
    b.add(
      particles(b, 'conf', {
        count: b.by({ portrait: 22, square: 14, landscape: 20 }),
        shapes: ['confetti', 'dot', 'star'],
        colors: [accent, ticket, '#ffffff', '#8ecae6'],
        size: [14, 30],
        drift: { x: [-30, 30], y: [60, 160] },
        spin: [90, 300],
        opacity: [0.7, 1],
        at: 0.4,
        z: 2,
      }),
    );
    void H;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.drift('stripes', { x: 0 }, { x: b.px(113) });
    b.fromTo('ticket', { opacity: 0, y: b.px(300), rotation: 8 }, { opacity: 1, y: 0, rotation: -2, duration: 0.9, ease: 'back.out(1.4)' }, 0.4);
    if (pct) b.fromTo('pct', { opacity: 0, scale: 0.3 }, { opacity: 1, scale: 1, duration: 0.6, ease: 'back.out(2.5)' }, 1.0);
    if (code) {
      b.fromTo('ch', { opacity: 0, y: b.px(10) }, { opacity: 1, y: 0, duration: 0.05, stagger: 0.09 }, 1.6, false);
      b.loop('caret', { opacity: 0 }, 1.6, 0.35);
      b.style(`.${b.c('caret')}{align-self:stretch}`);
    }
    if (expiry) b.fromTo('exp', { opacity: 0 }, { opacity: 1, duration: 0.5 }, 2.6);
  },
});
