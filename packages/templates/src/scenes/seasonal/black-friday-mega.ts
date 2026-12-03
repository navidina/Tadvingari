import { toPersianDigits } from '@tadvingari/shared';
import { bolt } from '../kit/art';
import { alpha, darken } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, centerStack, cta, glow, particles, words } from '../kit/fx';
import { color, num, text } from '../kit/params';
import { defineScene } from '../kit/scene';
import { escapeHtml } from '../../util';

/** Black Friday mega sale: black + neon, scrolling caution tapes, giant "up to N%" figure. */
export const blackFridayMega = defineScene({
  meta: {
    id: 'scene.black-friday-mega-sale',
    category: 'occasion',
    occasion: 'black_friday',
    nameFa: 'بلک‌فرایدی؛ حراج بزرگ',
    descriptionFa: 'تیزر پرانرژی بلک‌فرایدی با نوارهای متحرک، درصد تخفیف بزرگ نئونی و دکمهٔ خرید.',
    tags: ['بلک فرایدی', 'بلک‌فرایدی', 'جمعه سیاه', 'حراج', 'تخفیف', 'فروش ویژه', 'black friday', 'فروشگاه'],
    premium: false,
    defaultDuration: 6,
  },
  params: [
    text('title', 'عنوان', 'بلک فرایدی', 24),
    text('upTo', 'پیش‌وند درصد', 'تا', 8),
    num('discount', 'درصد تخفیف', 70, 5, 95, { unit: '٪' }),
    text('subtitle', 'توضیح', 'بزرگ‌ترین حراج سال', 50),
    text('cta', 'دکمه', 'همین الان بخرید', 28),
    text('tape', 'متن نوار', 'بلک فرایدی • حراج • BLACK FRIDAY', 50),
    color('bg', 'رنگ پس‌زمینه', '#0b0b10'),
    color('neon', 'رنگ نئون', '#ffe600'),
    color('hot', 'رنگ دوم', '#ff2e63'),
  ],
  swatch: ['#0b0b10', '#ffe600', '#ff2e63', '#ffffff'],
  brandColors: { neon: 0, hot: 1 },
  build(b) {
    const bg = b.color('bg');
    const neon = b.color('neon');
    const hot = b.color('hot');
    const { W, H } = b.f;
    const title = b.text('title');
    const pct = Math.round(b.num('discount'));
    const tapeText = b.text('tape');

    b.add(backdrop(b, 'bg', `radial-gradient(80% 60% at 50% 50%,#1d1d28 0%,${bg} 70%)`));
    b.add(glow(b, 'g1', hot, W * 0.2, H * 0.25, W * 0.9, 0.35));
    b.add(glow(b, 'g2', neon, W * 0.85, H * 0.8, W * 0.9, 0.18));

    // Two caution tapes crossing the frame.
    const tapeH = b.by({ portrait: 110, square: 90, landscape: 90 });
    const tapes: [string, number, number][] = b.by({
      portrait: [
        ['t1', 250, -12],
        ['t2', 1640, 9],
      ],
      square: [
        ['t1', 90, -8],
        ['t2', 950, 6],
      ],
      landscape: [
        ['t1', 70, -5],
        ['t2', 960, 4],
      ],
    });
    const unit = `<span class="${b.c('tu')}">${escapeHtml(tapeText)}</span>`;
    for (const [name, y, rot] of tapes) {
      b.style(
        `.${b.c(name)}{position:absolute;left:${b.u(-W * 0.25)};top:${b.u(y - tapeH / 2)};width:${b.u(W * 1.5)};height:${b.u(tapeH)};transform:rotate(${rot}deg);z-index:2;overflow:hidden;` +
          `background:${name === 't1' ? neon : hot};box-shadow:0 ${b.u(10)} ${b.u(30)} rgba(0,0,0,.5)}`,
      );
      b.add(`<div class="${b.c(name)}"><div class="${b.c(`${name}-in`)} ${b.c('tin')}"><div class="${b.c(`${name}-track`)} ${b.c('track')}">${unit.repeat(8)}</div></div></div>`);
    }
    b.style(
      `.${b.c('tin')}{position:absolute;left:0;top:0;width:100%;height:100%}` +
        `.${b.c('track')}{position:absolute;left:0;top:0;height:100%;display:flex;align-items:center;white-space:nowrap;direction:rtl}` +
        `.${b.c('tu')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(tapeH * 0.5)};padding:0 ${b.u(30)};color:${darken(bg, 0.2)};unicode-bidi:isolate}` +
        `.${b.c('t2')} .${b.c('tu')}{color:#fff}`,
    );

    // Centre block.
    const tw = b.by({ portrait: 960, square: 960, landscape: 1500 });
    const titleSize = fitFontSize(title, { boxWidth: tw, max: b.by({ portrait: 170, square: 120, landscape: 150 }), min: 60, maxLines: 1 });
    const pctSize = b.by({ portrait: 420, square: 300, landscape: 330 });
    centerStack(b, 'stack', (W - tw) / 2, 0, tw, H, { gap: b.by({ portrait: 10, square: 0, landscape: 0 }), z: 5 });
    b.style(
      `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.1;color:#fff;-webkit-text-stroke:${b.u(3)} #fff;letter-spacing:0}` +
        `.${b.c('pct')}{display:flex;align-items:center;gap:${b.u(20)};font-family:${b.fonts.heading};font-weight:900;color:${neon};line-height:1;` +
        `text-shadow:0 0 ${b.u(20)} ${alpha(neon, 0.9)},0 0 ${b.u(60)} ${alpha(neon, 0.6)}}` +
        `.${b.c('num')}{font-size:${b.u(pctSize)}}` +
        `.${b.c('side')}{display:flex;flex-direction:column;align-items:center;font-size:${b.u(pctSize * 0.24)};color:#fff;text-shadow:none}` +
        `.${b.c('side')} b{font-size:${b.u(pctSize * 0.4)};color:${neon};text-shadow:0 0 ${b.u(20)} ${alpha(neon, 0.8)}}` +
        `.${b.c('sub')}{font-size:${b.u(b.by({ portrait: 54, square: 40, landscape: 44 }))};font-weight:700;color:#fff;background:${hot};padding:${b.u(6)} ${b.u(28)};border-radius:${b.u(10)}}` +
        `.${b.c('ctaw')}{margin-top:${b.u(b.by({ portrait: 50, square: 24, landscape: 24 }))}}` +
        `.${b.c('flash')}{position:absolute;left:0;top:0;width:100%;height:100%;background:#fff;z-index:9;opacity:0;pointer-events:none}`,
    );
    const sub = b.text('subtitle');
    const ctaText = b.text('cta');
    const upTo = b.text('upTo');
    b.add(
      `<div class="${b.c('stack')}"><div class="${b.c('title')}">${words(b, title, 'title', { at: 0.35, reveal: 'pop', stagger: 0.1, duration: 0.5 })}</div>` +
        `<div class="${b.c('pct')}"><span class="${b.c('side')}">${upTo ? `<span>${escapeHtml(upTo)}</span>` : ''}<b>٪</b></span><span class="${b.c('num')}">${toPersianDigits(pct)}</span></div>` +
        (sub ? `<div class="${b.c('sub')}">${b.t('subtitle')}</div>` : '') +
        (ctaText ? `<div class="${b.c('ctaw')}">${cta(b, 'cta', ctaText, { bg: neon, fg: '#111', size: b.by({ portrait: 52, square: 38, landscape: 42 }), at: 1.9, arrow: true })}</div>` : '') +
        `</div>`,
    );
    // Lightning bolts.
    const bs = b.by({ portrait: 170, square: 120, landscape: 150 });
    const bolts: [number, number, number][] = b.by({
      portrait: [
        [50, 840, -12],
        [870, 1260, 14],
      ],
      square: [
        [60, 300, -12],
        [920, 620, 14],
      ],
      landscape: [
        [220, 330, -12],
        [1580, 600, 14],
      ],
    });
    bolts.forEach(([x, y, r], i) => {
      box(b, `bolt${i}`, x, y, bs, bs * 1.6, 'z-index:4');
      b.fromTo(`bolt${i}`, { opacity: 0, scale: 0, rotation: r - 40 }, { opacity: 1, scale: 1, rotation: r, duration: 0.4, ease: 'back.out(3)' }, 1.1 + i * 0.15);
      b.add(`<div class="${b.c(`bolt${i}`)}"><div class="${b.c('bolti')}" style="width:100%;height:100%">${bolt(i ? hot : neon)}</div></div>`);
    });
    b.add(
      particles(b, 'sparks', {
        count: b.by({ portrait: 18, square: 12, landscape: 16 }),
        shapes: ['sparkle', 'dot'],
        colors: [neon, '#ffffff', hot],
        size: [10, 26],
        drift: { x: [-20, 20], y: [-40, -10] },
        twinkle: [0.25, 0.6],
        opacity: [0.6, 1],
        at: 0.5,
        z: 3,
      }),
    );
    b.add(`<div class="${b.c('flash')}"></div>`);

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.2 }, 0);
    b.fromTo('flash', { opacity: 0.9 }, { opacity: 0, duration: 0.35, ease: 'power2.out' }, 0);
    b.fromTo('t1-in', { opacity: 0, x: b.px(-400) }, { opacity: 1, x: 0, duration: 0.6, ease: 'power3.out' }, 0.1);
    b.fromTo('t2-in', { opacity: 0, x: b.px(400) }, { opacity: 1, x: 0, duration: 0.6, ease: 'power3.out' }, 0.2);
    const travel = b.px(W * 0.5);
    b.drift('t1-track', { x: 0 }, { x: travel * (Math.min(b.D, 12) / 6) });
    b.drift('t2-track', { x: -travel * 0.6 }, { x: -travel * 0.6 - travel * (Math.min(b.D, 12) / 6) });
    b.fromTo('pct', { opacity: 0, scale: 2.4 }, { opacity: 1, scale: 1, duration: 0.55, ease: 'expo.out' }, 0.9);
    b.fromTo('flash', { opacity: 0.6 }, { opacity: 0, duration: 0.3, immediateRender: false }, 0.95);
    b.loop('num', { opacity: 0.82 }, 1.6, 0.18);
    if (sub) b.fromTo('sub', { opacity: 0, scaleX: 0 }, { opacity: 1, scaleX: 1, duration: 0.5, ease: 'power3.out' }, 1.4);
    b.loop('bolti', { scale: 1.12 }, 1.6, 0.3);
  },
});
