import { productBottle } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, badge, box, centerStack, imageOr, words } from '../kit/fx';
import { color, productImageParam, text } from '../kit/params';
import { defineScene } from '../kit/scene';
import { escapeHtml } from '../../util';

/** New arrival: scrolling outlined marquee, product card sliding in, "just landed" sticker. */
export const shopNewArrival = defineScene({
  meta: {
    id: 'scene.shop-new-arrival',
    category: 'shop',
    nameFa: 'محصول جدید رسید',
    descriptionFa: 'اعلام ورود محصول یا کالکشن جدید با نوشته‌های متحرک پس‌زمینه، کارت محصول و برچسب «جدید».',
    tags: ['محصول جدید', 'جدید', 'کالکشن', 'فروشگاه', 'معرفی', 'اینستاگرام', 'مد', 'پوشاک'],
    premium: false,
    defaultDuration: 6,
  },
  params: [
    text('sticker', 'برچسب', 'جدید رسید!', 14),
    text('title', 'عنوان', 'کالکشن پاییزه', 30),
    text('subtitle', 'توضیح', 'موجود در سایز و رنگ‌های متنوع', 60),
    text('swipe', 'راهنمای پایین', 'برای دیدن همه ورق بزنید', 40),
    text('marquee', 'متن پس‌زمینه', 'جدید', 12),
    productImageParam(),
    color('bg', 'رنگ پس‌زمینه', '#ff3d7f'),
    color('card', 'رنگ کارت', '#fff4f8'),
    color('ink', 'رنگ متن', '#1b1030'),
  ],
  swatch: ['#ff3d7f', '#fff4f8', '#1b1030', '#ffd23f'],
  brandColors: { bg: 0, ink: 1 },
  build(b) {
    const bg = b.color('bg');
    const card = b.color('card');
    const ink = b.color('ink');
    const fg = b.on(bg, ink, '#ffffff');
    const { W, H } = b.f;
    const title = b.text('title');
    const mq = b.text('marquee');
    const L = b.by({
      portrait: { card: [170, 330, 740, 900], text: [80, 1300, 920, 420], sticker: [840, 360, 260], rows: 7 },
      square: { card: [80, 140, 440, 600], text: [560, 120, 460, 760], sticker: [480, 170, 200], rows: 5 },
      landscape: { card: [200, 130, 620, 820], text: [960, 140, 880, 760], sticker: [770, 190, 230], rows: 5 },
    });
    const [cx, cy, cw, ch] = L.card as [number, number, number, number];
    const [tx, ty, tw, th] = L.text as [number, number, number, number];
    const [sx, sy, ss] = L.sticker as [number, number, number];
    const portrait = b.f.portrait;
    const titleSize = fitFontSize(title, { boxWidth: tw, max: b.by({ portrait: 140, square: 92, landscape: 120 }), min: 54, maxLines: 2 });

    b.add(backdrop(b, 'bg', `linear-gradient(135deg,${lighten(bg, 0.08)},${darken(bg, 0.12)})`));
    // Marquee rows of outlined words.
    const rowH = H / L.rows;
    const fontPx = rowH * 0.72;
    b.style(
      `.${b.c('mq')}{position:absolute;left:${b.u(-W * 0.5)};width:${b.u(W * 2)};height:${b.u(rowH)};display:flex;align-items:center;white-space:nowrap;direction:rtl;` +
        `font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(fontPx)};line-height:1;color:transparent;-webkit-text-stroke:${b.u(3)} ${alpha('#ffffff', 0.35)};z-index:1}` +
        `.${b.c('mq')} span{padding:0 ${b.u(30)}}`,
    );
    const unit = mq ? `<span>${escapeHtml(mq)}</span>` : '';
    const travel = W * 0.35 * Math.min(b.D, 12) / 6;
    for (let r = 0; r < L.rows; r++) {
      b.style(`.${b.c(`mq${r}`)}{top:${b.u(r * rowH)}}`);
      b.add(`<div class="${b.c('mq')} ${b.c(`mq${r}`)}">${unit.repeat(14)}</div>`);
      const dir = r % 2 ? 1 : -1;
      b.drift(`mq${r}`, { x: dir > 0 ? -b.px(travel) : 0 }, { x: dir > 0 ? 0 : -b.px(travel) });
    }

    // Product card.
    b.style(
      `.${b.c('card')}{position:absolute;left:${b.u(cx)};top:${b.u(cy)};width:${b.u(cw)};height:${b.u(ch)};z-index:3}` +
        `.${b.c('cardin')}{position:absolute;inset:0;border-radius:${b.u(48)};background:linear-gradient(170deg,#ffffff,${card});box-shadow:0 ${b.u(40)} ${b.u(80)} ${alpha(darken(bg, 0.6), 0.45)};overflow:hidden}` +
        `.${b.c('shape')}{position:absolute;left:12%;top:14%;width:76%;height:${b.u(cw * 0.76)};border-radius:50%;background:${alpha(bg, 0.16)}}` +
        `.${b.c('img')}{position:absolute;left:6%;top:6%;width:88%;height:88%;filter:drop-shadow(0 ${b.u(24)} ${b.u(24)} rgba(0,0,0,.25))}`,
    );
    b.add(
      `<div class="${b.c('card')}"><div class="${b.c('cardin')}"><div class="${b.c('shape')}"></div>${imageOr(b, 'img', b.image('productImage'), productBottle(b.c('pb'), bg, ink))}</div></div>`,
    );
    const sticker = b.text('sticker');
    if (sticker) b.add(badge(b, 'sticker', { x: sx, y: sy, size: ss, bg: '#ffd23f', fg: ink, big: sticker, at: 1.1 }));

    centerStack(b, 'stack', tx, ty, tw, th, { gap: 18, align: portrait ? 'center' : 'start' });
    b.style(
      `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.2;color:${fg};text-shadow:0 ${b.u(6)} 0 ${alpha(darken(bg, 0.4), 0.5)}}` +
        `.${b.c('sub')}{font-size:${b.u(b.by({ portrait: 50, square: 36, landscape: 44 }))};font-weight:600;color:${alpha(fg, 0.9)};text-wrap:balance}` +
        `.${b.c('swipe')}{display:inline-flex;align-items:center;gap:${b.u(14)};margin-top:${b.u(14)};font-size:${b.u(b.by({ portrait: 40, square: 30, landscape: 34 }))};font-weight:700;color:${ink};background:#fff;padding:${b.u(10)} ${b.u(28)};border-radius:999px}` +
        `.${b.c('arr')}{display:inline-block;width:1em;height:1em}`,
    );
    const sub = b.text('subtitle');
    const swipe = b.text('swipe');
    b.add(
      `<div class="${b.c('stack')}"><div class="${b.c('title')}">${words(b, title, 'title', { at: 0.7, reveal: 'slide', stagger: 0.12, duration: 0.7 })}</div>` +
        (sub ? `<div class="${b.c('sub')}">${words(b, sub, 'sub', { at: 1.3, reveal: 'rise', stagger: 0.05, duration: 0.5 })}</div>` : '') +
        (swipe
          ? `<div class="${b.c('swipe')}">${escapeHtml(swipe)}<span class="${b.c('arr')}"><svg viewBox="0 0 24 24"><path d="M15 5 L8 12 L15 19" stroke="${ink}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg></span></div>`
          : '') +
        `</div>`,
    );
    box(b, 'shade', 0, 0, W, H, `background:radial-gradient(60% 50% at 50% 50%,rgba(0,0,0,0) 40%,${alpha(darken(bg, 0.7), 0.35)} 100%);z-index:2;pointer-events:none`);
    b.add(`<div class="${b.c('shade')}"></div>`);

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo('mq', { opacity: 0 }, { opacity: 1, duration: 0.8, stagger: 0.06 }, 0);
    b.fromTo('card', { opacity: 0, x: -b.px(500), rotation: -25 }, { opacity: 1, x: 0, rotation: -4, duration: 1, ease: 'power4.out' }, 0.3);
    b.loop('cardin', { rotation: 3, y: -b.px(10) }, 1.4, 1.6);
    if (swipe) {
      b.fromTo('swipe', { opacity: 0, y: b.px(30) }, { opacity: 1, y: 0, duration: 0.5 }, 2.0);
      b.loop('arr', { x: -b.px(14) }, 2.5, 0.4);
    }
  },
});
