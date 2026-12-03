import { blossom, blossomBranch, svg } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, centerStack, glow, particles, words } from '../kit/fx';
import { color, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Spring title card: two blossoming branches, sun glow, butterflies of petals. */
export const nowruzSpringBlossom = defineScene({
  meta: {
    id: 'scene.nowruz-spring-blossom',
    category: 'occasion',
    occasion: 'nowruz',
    nameFa: 'تیتر بهاری با شکوفه',
    descriptionFa: 'تیتر لطیف بهاری با شاخه‌های شکوفه‌دار و گلبرگ‌های معلق؛ مناسب شروع ویدیوهای نوروزی.',
    tags: ['نوروز', 'بهار', 'شکوفه', 'تیتر', 'عنوان', 'اینترو', 'گل', 'سال نو'],
    premium: false,
    defaultDuration: 6,
  },
  params: [
    text('kicker', 'متن کوچک', 'نوروز ۱۴۰۶', 30),
    text('title', 'عنوان', 'بهار آمد', 30),
    text('subtitle', 'زیرعنوان', 'زمین نفس تازه کرد', 60),
    color('skyTop', 'رنگ بالای آسمان', '#ffe3ec'),
    color('skyBottom', 'رنگ پایین آسمان', '#e3f6ff'),
    color('ink', 'رنگ متن', '#7a2848'),
    color('petal', 'رنگ شکوفه', '#f48fb1'),
  ],
  swatch: ['#ffe3ec', '#e3f6ff', '#7a2848', '#f48fb1'],
  brandColors: { ink: 0, petal: 1 },
  build(b) {
    const top = b.color('skyTop');
    const bottom = b.color('skyBottom');
    const ink = b.color('ink');
    const petal = b.color('petal');
    const { W, H } = b.f;
    const title = b.text('title');
    const tw = b.by({ portrait: 880, square: 840, landscape: 1240 });
    const titleSize = fitFontSize(title, { boxWidth: tw, max: b.by({ portrait: 220, square: 180, landscape: 210 }), min: 80, maxLines: 2 });

    b.add(backdrop(b, 'bg', `linear-gradient(180deg,${top} 0%,${lighten(top, 0.5)} 45%,${bottom} 100%)`));
    b.add(glow(b, 'sun', '#fff3c4', W / 2, H * 0.42, b.by({ portrait: 1300, square: 1000, landscape: 1200 }), 0.9));
    // Rolling hills.
    b.style(`.${b.c('hills')}{position:absolute;left:0;bottom:0;width:100%;height:${b.u(b.by({ portrait: 420, square: 260, landscape: 300 }))};z-index:1}`);
    b.add(
      `<div class="${b.c('hills')}">${svg(
        '0 0 1000 300',
        `<path d="M0 120 C200 40 380 60 520 120 C680 190 820 90 1000 110 L1000 300 L0 300 Z" fill="${lighten('#8fd694', 0.25)}"/><path d="M0 200 C180 140 360 170 520 210 C700 250 850 170 1000 190 L1000 300 L0 300 Z" fill="#7cc98a"/>`,
        ' preserveAspectRatio="none"',
      )}</div>`,
    );
    const bw = b.by({ portrait: 760, square: 560, landscape: 760 });
    const bh = (bw * 420) / 600;
    box(b, 'b1', W - bw + 40, b.by({ portrait: 40, square: -20, landscape: -30 }), bw, bh, 'z-index:3');
    box(b, 'b2', -40, H - bh - b.by({ portrait: 260, square: 80, landscape: 60 }), bw, bh, 'z-index:3');
    b.style(`.${b.c('b1i')},.${b.c('b2i')}{width:100%;height:100%}.${b.c('b1i')}{transform-origin:100% 40%}.${b.c('b2i')}{transform-origin:0% 60%}.${b.c('b2m')}{width:100%;height:100%;transform:scale(-1,-1)}`);
    b.add(`<div class="${b.c('b1')}"><div class="${b.c('b1i')}">${blossomBranch(b.c('bra'), petal)}</div></div>`);
    b.add(`<div class="${b.c('b2')}"><div class="${b.c('b2i')}"><div class="${b.c('b2m')}">${blossomBranch(b.c('brb'), lighten(petal, 0.25))}</div></div></div>`);

    centerStack(b, 'stack', (W - tw) / 2, 0, tw, H * b.by({ portrait: 0.9, square: 1, landscape: 1 }), { gap: 16 });
    b.style(
      `.${b.c('kicker')}{display:inline-flex;align-items:center;gap:${b.u(14)};font-size:${b.u(b.by({ portrait: 46, square: 38, landscape: 42 }))};font-weight:700;color:${alpha(ink, 0.8)}}` +
        `.${b.c('kdot')}{display:inline-block;width:${b.u(46)};height:${b.u(46)}}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.2;color:${ink};text-shadow:0 ${b.u(6)} 0 ${alpha(lighten(petal, 0.4), 0.9)}}` +
        `.${b.c('sub')}{font-size:${b.u(b.by({ portrait: 56, square: 44, landscape: 50 }))};font-weight:500;color:${darken(ink, 0.1)};opacity:.85}`,
    );
    const fl = svg('-60 -60 120 120', blossom(0, 0, 55, petal, '#ffd166'));
    const kicker = b.text('kicker');
    const sub = b.text('subtitle');
    b.add(
      `<div class="${b.c('stack')}">${kicker ? `<div class="${b.c('kicker')}"><span class="${b.c('kdot')}">${fl}</span>${b.t('kicker')}<span class="${b.c('kdot')}">${fl}</span></div>` : ''}` +
        `<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.6, reveal: 'blur', stagger: 0.18, duration: 1 })}</div>` +
        (sub ? `<div class="${b.c('sub')}">${words(b, sub, 'sub', { at: 1.4, reveal: 'rise', stagger: 0.07, duration: 0.6 })}</div>` : '') +
        `</div>`,
    );
    b.add(
      particles(b, 'petals', {
        count: b.by({ portrait: 30, square: 22, landscape: 28 }),
        shapes: ['petal', 'petal', 'petal', 'dot'],
        colors: [petal, lighten(petal, 0.35), '#ffffff'],
        size: [18, 38],
        area: { x: [0, 100], y: [-10, 85] },
        drift: { x: [-90, 20], y: [80, 200] },
        spin: [120, 420],
        opacity: [0.6, 1],
        depth: true,
        at: 0.2,
        z: 6,
      }),
    );

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0);
    b.fromTo('sun', { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 2, ease: 'power2.out' }, 0);
    b.fromTo('hills', { y: b.px(200) }, { y: 0, duration: 1.2, ease: 'power3.out' }, 0.1);
    b.fromTo('b1', { opacity: 0, x: b.px(200), y: -b.px(60) }, { opacity: 1, x: 0, y: 0, duration: 1.3, ease: 'power3.out' }, 0.2);
    b.fromTo('b2', { opacity: 0, x: -b.px(200), y: b.px(60) }, { opacity: 1, x: 0, y: 0, duration: 1.3, ease: 'power3.out' }, 0.35);
    b.loop('b1i', { rotation: -3 }, 1.5, 2.2);
    b.loop('b2i', { rotation: 2.5 }, 1.6, 2.6);
    if (kicker) b.fromTo('kicker', { opacity: 0, y: b.px(24) }, { opacity: 1, y: 0, duration: 0.6 }, 0.4);
    b.loop('kdot', { rotation: 180 }, 0.5, 3);
  },
});
