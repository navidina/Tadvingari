import { pomegranate, pomegranateHalf, watermelon } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize, formatPercent } from '../kit/format';
import { backdrop, badge, box, centerStack, cta, dotPatternLayer, glow, imageOr, particles, words } from '../kit/fx';
import { color, num, productImageParam, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Yalda sale: crimson pomegranate world, discount sticker, product and CTA. */
export const yaldaSale = defineScene({
  meta: {
    id: 'scene.yalda-sale',
    category: 'occasion',
    occasion: 'yalda',
    nameFa: 'حراج یلدایی',
    descriptionFa: 'تبلیغ فروش ویژهٔ شب یلدا با انار و هندوانه، برچسب تخفیف، تصویر محصول و دکمهٔ خرید.',
    tags: ['یلدا', 'شب یلدا', 'حراج', 'تخفیف', 'فروش ویژه', 'انار', 'فروشگاه', 'زمستان'],
    premium: false,
    defaultDuration: 7,
  },
  params: [
    text('kicker', 'متن بالا', 'جشنوارهٔ یلدا', 30),
    text('title', 'عنوان', 'حراج یلدایی', 24),
    text('subtitle', 'توضیح', 'طولانی‌ترین تخفیف سال', 60),
    num('discount', 'درصد تخفیف', 40, 5, 90, { unit: '٪' }),
    text('cta', 'دکمه', 'خرید با تخفیف', 28),
    text('until', 'مهلت', 'فقط تا پایان شب یلدا', 30),
    productImageParam(),
    color('bg', 'رنگ پس‌زمینه', '#9e0f2b'),
    color('cream', 'رنگ متن', '#fff3e0'),
    color('gold', 'رنگ برچسب', '#ffc94a'),
  ],
  swatch: ['#9e0f2b', '#fff3e0', '#ffc94a', '#2e8b3a'],
  brandColors: { bg: 0, gold: 1 },
  build(b) {
    const bg = b.color('bg');
    const cream = b.color('cream');
    const gold = b.color('gold');
    const title = b.text('title');
    const percent = formatPercent(b.num('discount'));
    const L = b.by({
      portrait: { text: [80, 100, 920, 600], art: [190, 840, 700, 700], badge: [840, 900, 290], cta: [0, 1600], until: 1740, titleMax: 200, melon: [-60, 1420, 420] },
      square: { text: [480, 80, 540, 620], art: [50, 250, 440, 440], badge: [420, 250, 200], cta: [480, 770], until: 905, titleMax: 120, melon: [-40, 760, 320] },
      landscape: { text: [1000, 110, 840, 620], art: [190, 210, 640, 640], badge: [820, 270, 250], cta: [1000, 770], until: 925, titleMax: 160, melon: [-60, 800, 380] },
    });
    const [tx, ty, tw, th] = L.text as [number, number, number, number];
    const [ax, ay, aw, ah] = L.art as [number, number, number, number];
    const [bx, by, bs] = L.badge as [number, number, number];
    const [cx, cy] = L.cta as [number, number];
    const [mx, my, mw] = L.melon as [number, number, number];
    const titleSize = fitFontSize(title, { boxWidth: tw, max: L.titleMax, min: 70, maxLines: 2 });
    const portrait = b.f.portrait;

    b.add(backdrop(b, 'bg', `radial-gradient(100% 70% at 30% 40%,${lighten(bg, 0.12)} 0%,${bg} 50%,${darken(bg, 0.5)} 100%)`));
    b.add(dotPatternLayer(b, 'dots', cream, 0.12, 54));
    b.add(glow(b, 'glow', '#ff6b6b', ax + aw / 2, ay + ah / 2, aw * 1.5, 0.45));
    box(b, 'art', ax, ay, aw, ah, 'z-index:3');
    const url = b.image('productImage');
    if (url) {
      b.style(`.${b.c('ring')}{position:absolute;inset:0;border-radius:50%;background:radial-gradient(circle,${alpha(cream, 0.22)} 0%,${alpha(cream, 0.05)} 70%);border:${b.u(6)} solid ${alpha(gold, 0.6)}}.${b.c('img')}{position:absolute;inset:8%;filter:drop-shadow(0 ${b.u(30)} ${b.u(30)} rgba(0,0,0,.35))}`);
      b.add(`<div class="${b.c('art')}"><div class="${b.c('ring')} ${b.c('spin')}"></div>${imageOr(b, 'img', url, '')}</div>`);
    } else {
      b.style(`.${b.c('spin')}{position:absolute;inset:0}.${b.c('whole')}{position:absolute;left:-14%;top:-16%;width:52%;height:52%}`);
      b.add(`<div class="${b.c('art')}"><div class="${b.c('spin')}">${pomegranateHalf('#b30f2e')}</div><div class="${b.c('whole')}">${pomegranate(b.c('pw'), lighten(bg, 0.15))}</div></div>`);
      b.loop('whole', { y: -b.px(20), rotation: 8 }, 1.4, 1.2);
    }
    box(b, 'melon', mx, my, mw, mw * 0.42, 'z-index:4');
    b.style(`.${b.c('melon')} > div{width:100%;height:100%;transform:rotate(${portrait ? -14 : -10}deg)}`);
    b.add(`<div class="${b.c('melon')}"><div>${watermelon()}</div></div>`);

    centerStack(b, 'stack', tx, ty, tw, th, { gap: 16, align: portrait ? 'center' : 'start' });
    b.style(
      `.${b.c('kicker')}{display:inline-block;font-size:${b.u(42)};font-weight:700;color:${gold};border-bottom:${b.u(4)} solid ${alpha(gold, 0.6)};padding-bottom:${b.u(6)}}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.15;color:${cream};text-shadow:0 ${b.u(10)} ${b.u(26)} ${alpha('#000000', 0.35)}}` +
        `.${b.c('sub')}{font-size:${b.u(b.by({ portrait: 54, square: 38, landscape: 46 }))};font-weight:500;color:${alpha(cream, 0.88)}}` +
        `.${b.c('ctaw')}{position:absolute;left:${b.u(cx)};top:${b.u(cy)};width:${portrait ? '100%' : b.u(tw)};display:flex;justify-content:${portrait ? 'center' : 'flex-start'};z-index:6}` +
        `.${b.c('until')}{position:absolute;left:${b.u(portrait ? 0 : tx)};width:${portrait ? '100%' : b.u(tw)};top:${b.u(L.until)};text-align:${portrait ? 'center' : 'right'};font-weight:600;font-size:${b.u(b.by({ portrait: 40, square: 30, landscape: 34 }))};color:${alpha(cream, 0.8)};z-index:6}`,
    );
    const kicker = b.text('kicker');
    const sub = b.text('subtitle');
    b.add(
      `<div class="${b.c('stack')}">${kicker ? `<div class="${b.c('kicker')}">${b.t('kicker')}</div>` : ''}<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.4, reveal: 'drop', stagger: 0.14, duration: 0.9 })}</div>${
        sub ? `<div class="${b.c('sub')}">${words(b, sub, 'sub', { at: 1.2, reveal: 'rise', stagger: 0.06, duration: 0.5 })}</div>` : ''
      }</div>`,
    );
    if (percent) b.add(badge(b, 'badge', { x: bx, y: by, size: bs, bg: gold, fg: darken(bg, 0.3), big: percent, small: 'تخفیف', at: 1.4, ring: alpha(darken(bg, 0.3), 0.5) }));
    const ctaText = b.text('cta');
    if (ctaText) b.add(`<div class="${b.c('ctaw')}">${cta(b, 'cta', ctaText, { bg: cream, fg: bg, size: b.by({ portrait: 50, square: 36, landscape: 44 }), at: 2.0, arrow: true })}</div>`);
    if (b.text('until')) b.add(`<div class="${b.c('until')}">${b.t('until')}</div>`);
    b.add(
      particles(b, 'seeds', {
        count: b.by({ portrait: 26, square: 18, landscape: 24 }),
        shapes: ['seed', 'seed', 'sparkle'],
        colors: ['#e3173e', '#ff4d6d', gold],
        size: [16, 30],
        drift: { x: [-30, 30], y: [70, 180] },
        spin: [60, 220],
        opacity: [0.6, 1],
        depth: true,
        at: 0.3,
        z: 7,
      }),
    );

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0);
    b.drift('dots', { x: 0, y: 0 }, { x: b.px(40), y: b.px(60) });
    b.fromTo('art', { opacity: 0, scale: 0.4, rotation: -30 }, { opacity: 1, scale: 1, rotation: 0, duration: 1.1, ease: 'back.out(1.5)' }, 0.5);
    b.drift('spin', { rotation: 0 }, { rotation: 50 }, 1.6);
    b.fromTo('melon', { opacity: 0, x: -b.px(200) }, { opacity: 1, x: 0, duration: 0.9, ease: 'power3.out' }, 1.0);
    if (kicker) b.fromTo('kicker', { opacity: 0, y: -b.px(20) }, { opacity: 1, y: 0, duration: 0.5 }, 0.2);
    if (b.text('until')) b.fromTo('until', { opacity: 0 }, { opacity: 1, duration: 0.6 }, 2.5);
  },
});
