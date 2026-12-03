import { productBottle, svg } from '../kit/art';
import { alpha, lighten } from '../kit/color';
import { fitFontSize, formatPercent, formatPrice } from '../kit/format';
import { backdrop, box, centerStack, cta, imageOr, particles, priceBlock, words } from '../kit/fx';
import { CURRENCY_LABEL_FA, color, currencyParam, num, priceParam, productImageParam, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Black Friday product deal: spotlight on a podium, struck-through old price, neon new price. */
export const blackFridayDeal = defineScene({
  meta: {
    id: 'scene.black-friday-deal',
    category: 'occasion',
    occasion: 'black_friday',
    nameFa: 'پیشنهاد ویژهٔ بلک‌فرایدی',
    descriptionFa: 'معرفی یک محصول در نور صحنه با قیمت قبل و بعد از تخفیف، زمان محدود و دکمهٔ خرید.',
    tags: ['بلک فرایدی', 'بلک‌فرایدی', 'محصول', 'قیمت', 'تخفیف', 'پیشنهاد ویژه', 'حراج', 'فروشگاه'],
    premium: true,
    defaultDuration: 7,
  },
  params: [
    text('tag', 'برچسب', 'بلک فرایدی', 20),
    text('product', 'نام محصول', 'هدفون بی‌سیم پرو', 40),
    priceParam('oldPrice', 'قیمت قبل', '۴۹۰۰۰۰۰'),
    priceParam('newPrice', 'قیمت جدید', '۲۹۹۰۰۰۰'),
    currencyParam(),
    num('discount', 'درصد تخفیف', 39, 0, 95, { unit: '٪', helpFa: 'صفر یعنی برچسب درصد نمایش داده نشود.' }),
    text('timer', 'زمان محدود', 'فقط ۴۸ ساعت', 24),
    text('cta', 'دکمه', 'سفارش دهید', 24),
    productImageParam(),
    color('bg', 'رنگ پس‌زمینه', '#101014'),
    color('neon', 'رنگ نئون', '#ffe600'),
    color('hot', 'رنگ دوم', '#ff2e63'),
  ],
  swatch: ['#101014', '#ffe600', '#ff2e63', '#8a8a99'],
  brandColors: { neon: 0, hot: 1 },
  build(b) {
    const bg = b.color('bg');
    const neon = b.color('neon');
    const hot = b.color('hot');
    const { W, H } = b.f;
    const product = b.text('product');
    const unit = CURRENCY_LABEL_FA[b.select('currency')] ?? '';
    const pct = formatPercent(b.num('discount'));
    const L = b.by({
      portrait: { art: [240, 420, 600, 760], podium: [140, 1080, 800], text: [60, 1230, 960, 600], tag: [0, 150], price: 130, name: 66 },
      square: { art: [90, 200, 420, 560], podium: [40, 690, 520], text: [560, 120, 480, 840], tag: [560, 70], price: 104, name: 50 },
      landscape: { art: [240, 180, 520, 700], podium: [120, 800, 760], text: [1020, 130, 820, 820], tag: [1020, 70], price: 120, name: 58 },
    });
    const [ax, ay, aw, ah] = L.art as [number, number, number, number];
    const [px, py, pw] = L.podium as [number, number, number];
    const [tx, ty, tw, th] = L.text as [number, number, number, number];
    const portrait = b.f.portrait;
    const nameSize = fitFontSize(product, { boxWidth: tw, max: L.name, min: 34, maxLines: 2 });

    b.add(backdrop(b, 'bg', `radial-gradient(70% 50% at ${portrait ? '50% 40%' : '25% 50%'},#2a2a34 0%,${bg} 70%)`));
    // Spotlight cone.
    const coneX = ax + aw / 2;
    b.style(
      `.${b.c('cone')}{position:absolute;left:${b.u(coneX - pw * 0.8)};top:${b.u(-80)};width:${b.u(pw * 1.6)};height:${b.u(py + 160)};z-index:1;` +
        `background:linear-gradient(180deg,${alpha('#ffffff', 0.32)} 0%,${alpha('#ffffff', 0.04)} 100%);clip-path:polygon(42% 0,58% 0,100% 100%,0 100%);filter:blur(${b.u(10)})}`,
    );
    b.add(`<div class="${b.c('cone')}"></div>`);
    // Podium.
    box(b, 'podium', px, py - pw * 0.08, pw, pw * 0.26, 'z-index:2');
    b.add(
      `<div class="${b.c('podium')}">${svg(
        '0 0 400 104',
        `<ellipse cx="200" cy="70" rx="196" ry="32" fill="#1b1b22"/><rect x="4" y="30" width="392" height="40" fill="#24242d"/><ellipse cx="200" cy="30" rx="196" ry="30" fill="#33333f"/><ellipse cx="200" cy="30" rx="196" ry="30" fill="none" stroke="${neon}" stroke-width="3" opacity=".9"/>`,
      )}</div>`,
    );
    box(b, 'art', ax, ay, aw, ah, 'z-index:3');
    const url = b.image('productImage');
    b.style(`.${b.c('img')}{position:absolute;inset:0;filter:drop-shadow(0 ${b.u(30)} ${b.u(40)} rgba(0,0,0,.6))}`);
    b.add(`<div class="${b.c('art')}"><div class="${b.c('float')}" style="position:absolute;inset:0">${imageOr(b, 'img', url, productBottle(b.c('pb'), '#3b3b48', hot))}</div></div>`);

    // Tag.
    const tag = b.text('tag');
    const [tgx, tgy] = L.tag as [number, number];
    b.style(
      `.${b.c('tag')}{position:absolute;left:${b.u(tgx)};top:${b.u(tgy)};width:${portrait ? '100%' : b.u(tw)};display:flex;justify-content:${portrait ? 'center' : 'flex-start'};z-index:6}` +
        `.${b.c('tag')} span{display:inline-block;font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(b.by({ portrait: 64, square: 44, landscape: 52 }))};color:#111;background:${neon};padding:${b.u(4)} ${b.u(28)};transform:skewX(-8deg);box-shadow:${b.u(8)} ${b.u(8)} 0 ${hot}}`,
    );
    if (tag) b.add(`<div class="${b.c('tag')}"><span>${b.t('tag')}</span></div>`);
    if (pct) {
      const s = b.by({ portrait: 220, square: 150, landscape: 180 });
      box(b, 'pct', ax + aw - s * 0.6, ay + s * 0.1, s, s, `z-index:5;border-radius:50%;background:${hot};display:flex;align-items:center;justify-content:center;font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(s * 0.3)};color:#fff;box-shadow:0 0 ${b.u(40)} ${alpha(hot, 0.6)}`);
      b.add(`<div class="${b.c('pct')}">${pct}-</div>`);
      b.fromTo('pct', { opacity: 0, scale: 0, rotation: 90 }, { opacity: 1, scale: 1, rotation: -10, duration: 0.6, ease: 'back.out(2.5)' }, 2.4);
    }

    centerStack(b, 'stack', tx, ty, tw, th, { gap: b.by({ portrait: 22, square: 22, landscape: 26 }), align: portrait ? 'center' : 'start' });
    b.style(
      `.${b.c('name')}{font-family:${b.fonts.heading};font-weight:800;font-size:${b.u(nameSize)};color:#fff;line-height:1.3}` +
        `.${b.c('timer')}{display:inline-flex;align-items:center;gap:${b.u(12)};font-size:${b.u(b.by({ portrait: 40, square: 30, landscape: 34 }))};font-weight:700;color:${neon};border:${b.u(3)} solid ${alpha(neon, 0.6)};border-radius:999px;padding:${b.u(6)} ${b.u(24)}}` +
        `.${b.c('clock')}{display:inline-block;width:1.1em;height:1.1em}`,
    );
    const timer = b.text('timer');
    const ctaText = b.text('cta');
    const clock = svg('0 0 24 24', `<circle cx="12" cy="12" r="10" fill="none" stroke="${neon}" stroke-width="2.5"/><path d="M12 6 V12 L16 14" stroke="${neon}" stroke-width="2.5" fill="none" stroke-linecap="round"/>`);
    b.add(
      `<div class="${b.c('stack')}"><div class="${b.c('name')}">${words(b, product, 'name', { at: 0.9, reveal: 'slide', stagger: 0.08 })}</div>` +
        priceBlock(b, 'price', {
          oldPrice: formatPrice(b.raw('oldPrice')),
          newPrice: formatPrice(b.raw('newPrice')),
          unit,
          size: L.price,
          oldColor: '#9a9aab',
          strike: hot,
          newColor: neon,
          at: 1.3,
          align: portrait ? 'center' : 'start',
        }) +
        (timer ? `<div class="${b.c('timer')}"><span class="${b.c('clock')}">${clock}</span>${b.t('timer')}</div>` : '') +
        (ctaText ? `<div>${cta(b, 'cta', ctaText, { bg: hot, fg: '#fff', size: b.by({ portrait: 48, square: 36, landscape: 40 }), at: 3.0, arrow: true })}</div>` : '') +
        `</div>`,
    );
    b.add(
      particles(b, 'dust', {
        count: b.by({ portrait: 18, square: 12, landscape: 16 }),
        shapes: ['dot'],
        colors: ['#ffffff', lighten(neon, 0.3)],
        size: [4, 10],
        area: { x: portrait ? [25, 75] : [5, 45], y: [5, 70] },
        drift: { x: [-15, 15], y: [-30, 30] },
        twinkle: [0.8, 1.8],
        opacity: [0.3, 0.8],
        z: 4,
      }),
    );
    void W;
    void H;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo('cone', { opacity: 0, scaleY: 0.3, transformOrigin: '50% 0%' }, { opacity: 1, scaleY: 1, duration: 0.7, ease: 'power3.out' }, 0.1);
    b.fromTo('podium', { opacity: 0, y: b.px(60) }, { opacity: 1, y: 0, duration: 0.6, ease: 'power2.out' }, 0.2);
    b.fromTo('art', { opacity: 0, y: -b.px(300) }, { opacity: 1, y: 0, duration: 0.8, ease: 'bounce.out' }, 0.4);
    b.loop('float', { y: -b.px(16) }, 1.4, 1.2);
    if (tag) b.fromTo('tag', { opacity: 0, x: b.px(120) }, { opacity: 1, x: 0, duration: 0.5, ease: 'power3.out' }, 0.5);
    if (timer) b.fromTo('timer', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(2)' }, 2.6);
    if (timer) b.loop('clock', { rotation: 20 }, 3.2, 0.25);
  },
});
