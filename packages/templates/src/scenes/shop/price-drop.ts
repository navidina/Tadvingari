import { productBottle, svg } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize, formatPercent, formatPrice } from '../kit/format';
import { backdrop, badge, box, centerStack, cta, imageOr, priceBlock, words } from '../kit/fx';
import { CURRENCY_LABEL_FA, color, currencyParam, num, priceParam, productImageParam, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Price drop: a falling price chart, struck-through old price, big new price and badge. */
export const shopPriceDrop = defineScene({
  meta: {
    id: 'scene.shop-price-drop',
    category: 'shop',
    nameFa: 'کاهش قیمت',
    descriptionFa: 'اعلام کاهش قیمت با نمودار نزولی متحرک، قیمت قبل خط‌خورده، قیمت جدید بزرگ و درصد تخفیف.',
    tags: ['کاهش قیمت', 'قیمت', 'تخفیف', 'حراج', 'فروشگاه', 'ارزان', 'پیشنهاد', 'محصول'],
    premium: false,
    defaultDuration: 6,
  },
  params: [
    text('title', 'عنوان', 'قیمت شکست!', 24),
    text('product', 'نام محصول', 'کفش رانینگ مدل ایر', 40),
    priceParam('oldPrice', 'قیمت قبل', '۲۴۵۰۰۰۰'),
    priceParam('newPrice', 'قیمت جدید', '۱۶۹۰۰۰۰'),
    currencyParam(),
    num('discount', 'درصد تخفیف', 31, 0, 95, { unit: '٪', helpFa: 'صفر یعنی برچسب درصد نمایش داده نشود.' }),
    text('cta', 'دکمه', 'خرید از لینک بیو', 28),
    productImageParam(),
    color('bg', 'رنگ پس‌زمینه', '#0f9d8a'),
    color('price', 'رنگ قیمت جدید', '#ffe14d'),
    color('alert', 'رنگ هشدار', '#ff4d4d'),
  ],
  swatch: ['#0f9d8a', '#ffe14d', '#ff4d4d', '#ffffff'],
  brandColors: { bg: 0, price: 1 },
  build(b) {
    const bg = b.color('bg');
    const priceC = b.color('price');
    const alert = b.color('alert');
    const fg = b.on(bg, '#10202a', '#ffffff');
    const { W, H } = b.f;
    const title = b.text('title');
    const L = b.by({
      portrait: { chart: [60, 140, 960, 560], prod: [300, 700, 480], text: [60, 1180, 960, 640], badge: [830, 760, 260], price: 150 },
      square: { chart: [40, 60, 1000, 380], prod: [70, 420, 400], text: [500, 360, 540, 660], badge: [420, 450, 170], price: 96 },
      landscape: { chart: [80, 60, 1760, 420], prod: [220, 360, 600], text: [960, 380, 880, 640], badge: [760, 420, 220], price: 120 },
    });
    const [gx, gy, gw, gh] = L.chart as [number, number, number, number];
    const [px, py, ps] = L.prod as [number, number, number];
    const [tx, ty, tw, th] = L.text as [number, number, number, number];
    const [bx, by, bs] = L.badge as [number, number, number];
    const portrait = b.f.portrait;
    const titleSize = fitFontSize(title, { boxWidth: b.by({ portrait: 900, square: 560, landscape: 900 }), max: b.by({ portrait: 130, square: 90, landscape: 110 }), min: 50, maxLines: 1 });

    b.add(backdrop(b, 'bg', `linear-gradient(160deg,${lighten(bg, 0.12)},${darken(bg, 0.25)})`));
    // Grid lines.
    b.add(backdrop(b, 'grid', `repeating-linear-gradient(0deg,${alpha('#ffffff', 0.07)} 0 ${b.u(2)},transparent ${b.u(2)} ${b.u(90)}),repeating-linear-gradient(90deg,${alpha('#ffffff', 0.07)} 0 ${b.u(2)},transparent ${b.u(2)} ${b.u(90)})`));
    // Falling chart line + arrow head.
    box(b, 'chart', gx, gy, gw, gh, 'z-index:2');
    b.add(
      `<div class="${b.c('chart')}">${svg(
        '0 0 1000 400',
        `<path class="${b.c('line')}" d="M20 40 L200 90 L300 60 L470 200 L560 170 L760 330 L900 360" stroke="${alert}" stroke-width="16" fill="none" stroke-linecap="round" stroke-linejoin="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>` +
          `<path class="${b.c('head')}" d="M900 360 L860 316 M900 360 L846 372" stroke="${alert}" stroke-width="16" fill="none" stroke-linecap="round" opacity="0"/>`,
        ' preserveAspectRatio="none"',
      )}</div>`,
    );
    // Title chip on top of chart.
    b.style(
      `.${b.c('title')}{position:absolute;left:0;width:100%;top:${b.u(b.by({ portrait: 60, square: 30, landscape: 40 }))};text-align:center;z-index:4;font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};color:${fg};line-height:1.2}` +
        (b.f.square ? `.${b.c('title')}{text-align:right;padding-right:${b.u(50)}}` : ''),
    );
    b.add(`<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.2, reveal: 'drop', stagger: 0.12, duration: 0.8 })}</div>`);
    // Product in a white circle.
    b.style(
      `.${b.c('prod')}{position:absolute;left:${b.u(px)};top:${b.u(py)};width:${b.u(ps)};height:${b.u(ps)};border-radius:50%;background:#fff;box-shadow:0 ${b.u(30)} ${b.u(60)} rgba(0,0,0,.25);z-index:3}` +
        `.${b.c('img')}{position:absolute;inset:10%}`,
    );
    b.add(`<div class="${b.c('prod')}">${imageOr(b, 'img', b.image('productImage'), productBottle(b.c('pb'), bg, '#1d1d24'))}</div>`);
    const pct = formatPercent(b.num('discount'));
    if (pct) b.add(badge(b, 'badge', { x: bx, y: by, size: bs, bg: alert, fg: '#fff', big: pct, small: 'ارزان‌تر', at: 2.2 }));

    centerStack(b, 'stack', tx, ty, tw, th, { gap: 18, align: portrait ? 'center' : 'start' });
    b.style(`.${b.c('name')}{font-size:${b.u(b.by({ portrait: 56, square: 40, landscape: 48 }))};font-weight:700;color:${fg}}`);
    const product = b.text('product');
    const ctaText = b.text('cta');
    b.add(
      `<div class="${b.c('stack')}">${product ? `<div class="${b.c('name')}">${b.t('product')}</div>` : ''}` +
        priceBlock(b, 'price', {
          oldPrice: formatPrice(b.raw('oldPrice')),
          newPrice: formatPrice(b.raw('newPrice')),
          unit: CURRENCY_LABEL_FA[b.select('currency')] ?? '',
          size: L.price,
          oldColor: alpha(fg, 0.75),
          strike: alert,
          newColor: priceC,
          at: 1.4,
          align: portrait ? 'center' : 'start',
        }) +
        (ctaText ? `<div>${cta(b, 'cta', ctaText, { bg: '#ffffff', fg: darken(bg, 0.3), size: b.by({ portrait: 46, square: 32, landscape: 40 }), at: 2.8, arrow: true })}</div>` : '') +
        `</div>`,
    );
    void W;
    void H;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo('line', { attr: { 'stroke-dashoffset': 100 } }, { attr: { 'stroke-dashoffset': 0 }, duration: 1.2, ease: 'power2.in' }, 0.3);
    b.fromTo('head', { opacity: 0 }, { opacity: 1, duration: 0.1 }, 1.5);
    b.fromTo('chart', { y: 0 }, { y: b.px(14), duration: 0.12, repeat: 3, yoyo: true }, 1.5);
    b.fromTo('prod', { opacity: 0, scale: 0.3 }, { opacity: 1, scale: 1, duration: 0.8, ease: 'back.out(1.8)' }, 0.8);
    if (product) b.fromTo('name', { opacity: 0, y: b.px(20) }, { opacity: 1, y: 0, duration: 0.5 }, 1.1);
  },
});
