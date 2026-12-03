import { checkCircle, productBottle } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize, formatPrice } from '../kit/format';
import { backdrop, box, centerStack, cta, dotPatternLayer, imageOr, particles, words } from '../kit/fx';
import { CURRENCY_LABEL_FA, color, currencyParam, priceParam, productImageParam, text } from '../kit/params';
import { defineScene } from '../kit/scene';
import { escapeHtml } from '../../util';

/** Product showcase: hero image on a colour disc, three feature bullets, price and CTA. */
export const shopProductShowcase = defineScene({
  meta: {
    id: 'scene.shop-product-showcase',
    category: 'shop',
    nameFa: 'معرفی محصول با ویژگی‌ها',
    descriptionFa: 'ویدیوی معرفی محصول برای فروشگاه‌های اینستاگرامی با تصویر محصول، سه ویژگی کلیدی، قیمت و دکمهٔ سفارش.',
    tags: ['محصول', 'معرفی محصول', 'فروشگاه', 'ویژگی', 'قیمت', 'اینستاگرام', 'تبلیغ', 'سفارش'],
    premium: false,
    defaultDuration: 8,
  },
  params: [
    text('brand', 'نام برند', 'برند شما', 24),
    text('product', 'نام محصول', 'سرم آبرسان ویتامین C', 40),
    text('feature1', 'ویژگی ۱', 'مناسب انواع پوست', 40),
    text('feature2', 'ویژگی ۲', 'ارسال رایگان به سراسر ایران', 40),
    text('feature3', 'ویژگی ۳', 'ضمانت اصالت کالا', 40),
    priceParam('price', 'قیمت', '۳۸۵۰۰۰'),
    currencyParam(),
    text('cta', 'دکمه', 'سفارش در دایرکت', 28),
    productImageParam(),
    color('bg', 'رنگ پس‌زمینه', '#f3efff'),
    color('primary', 'رنگ اصلی', '#6c4cf5'),
    color('accent', 'رنگ تأکید', '#ffb84d'),
  ],
  swatch: ['#f3efff', '#6c4cf5', '#ffb84d', '#1e1a3a'],
  brandColors: { primary: 0, accent: 1 },
  build(b) {
    const bg = b.color('bg');
    const primary = b.color('primary');
    const accent = b.color('accent');
    const ink = b.on(bg, darken(primary, 0.65), '#ffffff');
    const product = b.text('product');
    const L = b.by({
      portrait: { disc: [190, 170, 700], text: [90, 920, 900, 860], name: 84, feat: 44, price: 84 },
      square: { disc: [70, 190, 470], text: [560, 60, 470, 960], name: 56, feat: 32, price: 60 },
      landscape: { disc: [140, 160, 760], text: [1000, 90, 840, 900], name: 76, feat: 40, price: 76 },
    });
    const [dx, dy, ds] = L.disc as [number, number, number];
    const [tx, ty, tw, th] = L.text as [number, number, number, number];
    const portrait = b.f.portrait;
    const nameSize = fitFontSize(product, { boxWidth: tw, max: L.name, min: 40, maxLines: 2 });

    b.add(backdrop(b, 'bg', `linear-gradient(160deg,${lighten(bg, 0.5)} 0%,${bg} 60%,${darken(bg, 0.06)} 100%)`));
    b.add(dotPatternLayer(b, 'dots', primary, 0.18, 46));
    b.style(
      `.${b.c('disc')}{position:absolute;left:${b.u(dx)};top:${b.u(dy)};width:${b.u(ds)};height:${b.u(ds)};border-radius:50%;background:radial-gradient(circle at 35% 30%,${lighten(primary, 0.35)},${primary} 70%);box-shadow:0 ${b.u(40)} ${b.u(80)} ${alpha(primary, 0.35)};z-index:2}` +
        `.${b.c('ring')}{position:absolute;left:${b.u(dx - 40)};top:${b.u(dy - 40)};width:${b.u(ds + 80)};height:${b.u(ds + 80)};border-radius:50%;border:${b.u(4)} dashed ${alpha(primary, 0.4)};z-index:1}` +
        `.${b.c('dot')}{position:absolute;left:${b.u(dx + ds * 0.82)};top:${b.u(dy + ds * 0.02)};width:${b.u(ds * 0.16)};height:${b.u(ds * 0.16)};border-radius:50%;background:${accent};z-index:3}`,
    );
    b.add(`<div class="${b.c('ring')}"></div><div class="${b.c('disc')}"></div><div class="${b.c('dot')}"></div>`);
    box(b, 'art', dx - ds * 0.05, dy - ds * 0.12, ds * 1.1, ds * 1.12, 'z-index:4');
    b.style(`.${b.c('img')}{position:absolute;inset:0;filter:drop-shadow(0 ${b.u(30)} ${b.u(30)} rgba(0,0,0,.3))}`);
    b.add(`<div class="${b.c('art')}"><div class="${b.c('float')}" style="position:absolute;inset:0">${imageOr(b, 'img', b.image('productImage'), productBottle(b.c('pb'), accent, darken(primary, 0.4)))}</div></div>`);

    centerStack(b, 'stack', tx, ty, tw, th, { gap: b.by({ portrait: 22, square: 16, landscape: 22 }), align: portrait ? 'center' : 'start' });
    b.style(
      `.${b.c('brand')}{font-size:${b.u(L.feat * 0.9)};font-weight:800;color:${primary};background:${alpha(primary, 0.12)};padding:${b.u(6)} ${b.u(22)};border-radius:999px}` +
        `.${b.c('name')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(nameSize)};line-height:1.25;color:${ink}}` +
        `.${b.c('feats')}{display:flex;flex-direction:column;gap:${b.u(L.feat * 0.45)};align-items:${portrait ? 'center' : 'flex-start'}}` +
        `.${b.c('feat')}{display:flex;align-items:center;gap:${b.u(16)};font-size:${b.u(L.feat)};font-weight:600;color:${alpha(ink, 0.85)};background:#fff;border-radius:${b.u(18)};padding:${b.u(10)} ${b.u(22)};box-shadow:0 ${b.u(8)} ${b.u(20)} ${alpha(primary, 0.12)}}` +
        `.${b.c('chk')}{display:inline-block;width:${b.u(L.feat * 1.1)};height:${b.u(L.feat * 1.1)};flex:none}` +
        `.${b.c('pricew')}{display:inline-flex;align-items:baseline;gap:${b.u(12)};font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(L.price)};color:${primary}}` +
        `.${b.c('pricew')} small{font-size:${b.u(L.price * 0.38)};font-weight:700;color:${alpha(ink, 0.7)}}`,
    );
    const brand = b.text('brand');
    const feats = ['feature1', 'feature2', 'feature3'].map((k) => b.text(k)).filter(Boolean);
    const price = formatPrice(b.raw('price'));
    const unit = CURRENCY_LABEL_FA[b.select('currency')] ?? '';
    const ctaText = b.text('cta');
    const chk = checkCircle(primary);
    b.add(
      `<div class="${b.c('stack')}">${brand ? `<div class="${b.c('brand')}">${b.t('brand')}</div>` : ''}` +
        `<div class="${b.c('name')}">${words(b, product, 'name', { at: 0.6, reveal: 'rise', stagger: 0.08 })}</div>` +
        (feats.length ? `<div class="${b.c('feats')}">${feats.map((f) => `<div class="${b.c('feat')}"><span class="${b.c('chk')}">${chk}</span>${escapeHtml(f)}</div>`).join('')}</div>` : '') +
        (price ? `<div class="${b.c('pricew')}">${escapeHtml(price)}${unit ? `<small>${escapeHtml(unit)}</small>` : ''}</div>` : '') +
        (ctaText ? `<div>${cta(b, 'cta', ctaText, { bg: primary, fg: b.on(primary), size: b.by({ portrait: 46, square: 32, landscape: 40 }), at: 3.6, arrow: true })}</div>` : '') +
        `</div>`,
    );
    b.add(
      particles(b, 'spark', {
        count: b.by({ portrait: 10, square: 8, landscape: 10 }),
        shapes: ['sparkle'],
        colors: [accent, primary, '#ffffff'],
        size: [20, 40],
        area: portrait ? { x: [12, 88], y: [6, 48] } : { x: [4, 50], y: [8, 90] },
        drift: { x: [-10, 10], y: [-20, 20] },
        twinkle: [0.6, 1.2],
        opacity: [0.7, 1],
        at: 0.8,
        z: 5,
      }),
    );

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo('disc', { scale: 0 }, { scale: 1, duration: 0.9, ease: 'elastic.out(1,0.65)' }, 0.1);
    b.fromTo('ring', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.9, ease: 'power3.out' }, 0.25);
    b.drift('ring', { rotation: 0 }, { rotation: 60 }, 1.1);
    b.fromTo('dot', { scale: 0 }, { scale: 1, duration: 0.5, ease: 'back.out(3)' }, 0.7);
    b.fromTo('art', { opacity: 0, y: b.px(160), rotation: -12 }, { opacity: 1, y: 0, rotation: 0, duration: 1, ease: 'power3.out' }, 0.35);
    b.loop('float', { y: -b.px(18), rotation: 2 }, 1.4, 1.5);
    if (brand) b.fromTo('brand', { opacity: 0, y: -b.px(20) }, { opacity: 1, y: 0, duration: 0.5 }, 0.4);
    if (feats.length) b.fromTo('feat', { opacity: 0, x: b.px(80) }, { opacity: 1, x: 0, duration: 0.55, ease: 'power3.out', stagger: 0.3 }, 1.4);
    if (price) b.fromTo('pricew', { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.6, ease: 'back.out(2.4)' }, 2.9);
  },
});
