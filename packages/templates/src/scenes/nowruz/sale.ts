import { blossomBranch, giftBox, giftLid, shoppingBag } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize, formatPercent } from '../kit/format';
import { backdrop, badge, box, centerStack, cta, glow, imageOr, particles, words } from '../kit/fx';
import { color, num, productImageParam, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Nowruz sale: big discount sticker, spring palette, product (or gift art) and CTA. */
export const nowruzSale = defineScene({
  meta: {
    id: 'scene.nowruz-sale',
    category: 'occasion',
    occasion: 'nowruz',
    nameFa: 'حراج و تخفیف نوروزی',
    descriptionFa: 'تبلیغ تخفیف عید با برچسب درصد تخفیف، تصویر محصول، دکمهٔ خرید و شکوفه‌های بهاری.',
    tags: ['نوروز', 'عید', 'حراج', 'تخفیف', 'فروش ویژه', 'فروشگاه', 'بهار', 'اینستاگرام'],
    premium: false,
    defaultDuration: 7,
  },
  params: [
    text('kicker', 'متن بالای عنوان', 'فروش ویژهٔ عید', 30),
    text('title', 'عنوان', 'حراج نوروزی', 24),
    text('subtitle', 'توضیح', 'روی همهٔ محصولات فروشگاه', 60),
    num('discount', 'درصد تخفیف', 30, 5, 90, { unit: '٪' }),
    text('cta', 'دکمه', 'همین حالا خرید کنید', 28),
    text('until', 'مهلت', 'فقط تا ۱۳ فروردین', 30),
    productImageParam(),
    color('primary', 'رنگ اصلی', '#14795a'),
    color('highlight', 'رنگ برچسب', '#ef476f'),
    color('bg', 'رنگ پس‌زمینه', '#f4fbf2'),
  ],
  swatch: ['#f4fbf2', '#14795a', '#ef476f', '#ffd166'],
  brandColors: { primary: 0, highlight: 1 },
  build(b) {
    const primary = b.color('primary');
    const hi = b.color('highlight');
    const bg = b.color('bg');
    const ink = b.on(bg, darken(primary, 0.55), '#ffffff');
    const title = b.text('title');
    const percent = formatPercent(b.num('discount'));
    const L = b.by({
      portrait: { text: [90, 110, 900, 560], art: [190, 780, 700, 700], badge: [850, 860, 290], cta: [0, 1560], until: 1690, titleMax: 190, branch: [520, 1480, 600] },
      square: { text: [470, 70, 560, 600], art: [60, 300, 440, 440], badge: [400, 290, 210], cta: [470, 760], until: 900, titleMax: 130, branch: [-60, 810, 420] },
      landscape: { text: [1010, 110, 820, 640], art: [170, 230, 640, 640], badge: [820, 300, 260], cta: [1010, 780], until: 930, titleMax: 160, branch: [-80, 760, 520] },
    });
    const [tx, ty, tw, th] = L.text as [number, number, number, number];
    const [ax, ay, aw, ah] = L.art as [number, number, number, number];
    const [bx, by, bs] = L.badge as [number, number, number];
    const [cx, cy] = L.cta as [number, number];
    const [brx, bry, brw] = L.branch as [number, number, number];
    const titleSize = fitFontSize(title, { boxWidth: tw, max: L.titleMax, min: 70, maxLines: 2 });

    b.add(backdrop(b, 'bg', `radial-gradient(90% 60% at 70% 20%,${lighten(bg, 0.5)} 0%,${bg} 60%,${darken(bg, 0.06)} 100%)`));
    // Organic blobs.
    b.style(
      `.${b.c('blob1')},.${b.c('blob2')}{position:absolute;border-radius:42% 58% 63% 37%/45% 41% 59% 55%}` +
        `.${b.c('blob1')}{left:${b.u(ax - aw * 0.12)};top:${b.u(ay - ah * 0.08)};width:${b.u(aw * 1.24)};height:${b.u(ah * 1.16)};background:linear-gradient(140deg,${lighten(primary, 0.25)},${primary})}` +
        `.${b.c('blob2')}{left:${b.u(ax + aw * 0.55)};top:${b.u(ay - ah * 0.18)};width:${b.u(aw * 0.5)};height:${b.u(aw * 0.5)};background:${alpha(hi, 0.18)}}`,
    );
    b.add(`<div class="${b.c('blob2')}"></div><div class="${b.c('blob1')}"></div>`);
    b.add(glow(b, 'glow', '#ffffff', ax + aw / 2, ay + ah / 2, aw * 1.1, 0.35));

    // Product or gift art.
    box(b, 'art', ax, ay, aw, ah, 'z-index:4');
    const url = b.image('productImage');
    if (url) {
      b.add(`<div class="${b.c('art')}">${imageOr(b, 'img', url, '')}</div>`);
      b.style(`.${b.c('img')}{position:absolute;inset:6%;filter:drop-shadow(0 ${b.u(30)} ${b.u(30)} rgba(0,0,0,.3))}`);
    } else {
      b.style(
        `.${b.c('gbox')}{position:absolute;left:8%;top:44%;width:56%;height:46%}.${b.c('glid')}{position:absolute;left:3%;top:30%;width:66%;height:30%}` +
          `.${b.c('gbag')}{position:absolute;left:52%;top:30%;width:44%;height:62%}`,
      );
      b.add(
        `<div class="${b.c('art')}"><div class="${b.c('gbag')}">${shoppingBag(b.c('bag'), '#ffd166', darken(primary, 0.4))}</div>` +
          `<div class="${b.c('gbox')}">${giftBox(b.c('gb'), hi, '#ffd166')}</div><div class="${b.c('glid')}">${giftLid(b.c('gl'), hi, '#ffd166')}</div></div>`,
      );
      b.loop('glid', { y: -b.px(18), rotation: -3 }, 1.6, 0.9);
    }
    box(b, 'branch', brx, bry, brw, (brw * 420) / 600, 'z-index:5');
    b.add(`<div class="${b.c('branch')}">${blossomBranch(b.c('br'), '#f9b6c8')}</div>`);

    centerStack(b, 'stack', tx, ty, tw, th, { gap: 18, align: b.f.portrait ? 'center' : 'start' });
    b.style(
      `.${b.c('kicker')}{display:inline-block;background:${primary};color:${b.on(primary)};font-weight:700;font-size:${b.u(40)};padding:${b.u(8)} ${b.u(28)};border-radius:${b.u(16)}}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;color:${darken(primary, 0.15)};font-size:${b.u(titleSize)};line-height:1.2;text-wrap:balance}` +
        `.${b.c('sub')}{font-size:${b.u(b.by({ portrait: 50, square: 38, landscape: 46 }))};font-weight:500;color:${alpha(ink, 0.85)};line-height:1.55}` +
        `.${b.c('ctaw')}{position:absolute;left:${b.u(cx)};top:${b.u(cy)};width:${b.f.portrait ? '100%' : b.u(tw)};display:flex;justify-content:${b.f.portrait ? 'center' : 'flex-start'};z-index:6}` +
        `.${b.c('until')}{position:absolute;left:${b.u(b.f.portrait ? 0 : tx)};width:${b.f.portrait ? '100%' : b.u(tw)};top:${b.u(L.until)};text-align:${b.f.portrait ? 'center' : 'right'};font-weight:700;font-size:${b.u(b.by({ portrait: 40, square: 32, landscape: 36 }))};color:${hi};z-index:6}`,
    );
    const kicker = b.text('kicker');
    const sub = b.text('subtitle');
    b.add(
      `<div class="${b.c('stack')}">${kicker ? `<div class="${b.c('kicker')}">${b.t('kicker')}</div>` : ''}<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.4, reveal: 'pop', stagger: 0.12 })}</div>${
        sub ? `<div class="${b.c('sub')}">${words(b, sub, 'sub', { at: 1.0, reveal: 'rise', stagger: 0.05, duration: 0.5 })}</div>` : ''
      }</div>`,
    );
    if (percent) b.add(badge(b, 'badge', { x: bx, y: by, size: bs, bg: hi, fg: '#ffffff', big: percent, small: 'تخفیف', at: 1.3, ring: alpha('#ffffff', 0.7) }));
    const ctaText = b.text('cta');
    if (ctaText) b.add(`<div class="${b.c('ctaw')}">${cta(b, 'cta', ctaText, { bg: primary, fg: b.on(primary), size: b.by({ portrait: 50, square: 38, landscape: 44 }), at: 2.0, arrow: true })}</div>`);
    if (b.text('until')) b.add(`<div class="${b.c('until')}">${b.t('until')}</div>`);
    b.add(
      particles(b, 'petals', {
        count: b.by({ portrait: 20, square: 14, landscape: 18 }),
        shapes: ['petal', 'petal', 'confetti'],
        colors: ['#f9b6c8', '#f48fb1', '#ffd166', lighten(primary, 0.3)],
        size: [18, 34],
        drift: { x: [-50, 50], y: [80, 200] },
        spin: [120, 400],
        opacity: [0.6, 0.95],
        at: 0.2,
        z: 7,
      }),
    );

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0);
    b.fromTo(['blob1', 'blob2'], { scale: 0.3, opacity: 0 }, { scale: 1, opacity: 1, duration: 1, ease: 'elastic.out(1,0.6)', stagger: 0.12 }, 0.1);
    b.drift('blob1', { rotation: 0 }, { rotation: 18 }, 1.2);
    b.fromTo('art', { opacity: 0, y: b.px(120), scale: 0.85 }, { opacity: 1, y: 0, scale: 1, duration: 0.9, ease: 'power3.out' }, 0.6);
    b.fromTo('branch', { opacity: 0, x: b.px(-120) }, { opacity: 1, x: 0, duration: 1, ease: 'power2.out' }, 0.8);
    if (kicker) b.fromTo('kicker', { opacity: 0, y: -b.px(30) }, { opacity: 1, y: 0, duration: 0.5, ease: 'power2.out' }, 0.2);
    if (b.text('until')) b.fromTo('until', { opacity: 0 }, { opacity: 1, duration: 0.6 }, 2.4);
  },
});
