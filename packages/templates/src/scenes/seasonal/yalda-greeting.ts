import { candle, hafezBook, pomegranate, pomegranateHalf, svg, watermelon } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, centerStack, glow, particles, words } from '../kit/fx';
import { color, text, textarea } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Yalda night greeting: moonlit crimson sky, pomegranate, watermelon, candle and Hafez. */
export const yaldaGreeting = defineScene({
  meta: {
    id: 'scene.yalda-greeting',
    category: 'occasion',
    occasion: 'yalda',
    nameFa: 'تبریک شب یلدا',
    descriptionFa: 'کارت تبریک شب یلدا با انار، هندوانه، شمع، دیوان حافظ و آسمان پرستاره.',
    tags: ['یلدا', 'شب یلدا', 'تبریک', 'انار', 'هندوانه', 'حافظ', 'زمستان', 'چله'],
    premium: false,
    defaultDuration: 7,
  },
  params: [
    text('title', 'عنوان', 'شب یلدا مبارک', 28),
    textarea('verse', 'شعر یا پیام', 'بلندترین شب سال\nگرم‌ترین دورهمی‌ها', 90),
    text('sender', 'فرستنده', '', 40, { placeholderFa: 'مثلاً از طرف خانوادهٔ شما' }),
    color('night', 'رنگ شب', '#2a0b1d'),
    color('accent', 'رنگ اصلی', '#e63950'),
    color('gold', 'رنگ طلایی', '#f4c06a'),
  ],
  swatch: ['#2a0b1d', '#e63950', '#f4c06a', '#2e8b3a'],
  brandColors: { night: 0, accent: 1 },
  build(b) {
    const night = b.color('night');
    const red = b.color('accent');
    const gold = b.color('gold');
    const { W, H } = b.f;
    const title = b.text('title');
    const verse = b.text('verse');
    const L = b.by({
      portrait: { text: [90, 300, 900, 640], titleMax: 180, verse: 56, moon: [120, 120, 170], art: [-30, 1040, 1140, 800] },
      square: { text: [90, 60, 900, 430], titleMax: 140, verse: 42, moon: [900, 70, 130], art: [140, 520, 800, 540] },
      landscape: { text: [1010, 170, 820, 600], titleMax: 150, verse: 48, moon: [180, 70, 150], art: [60, 360, 920, 640] },
    });
    const [tx, ty, tw, th] = L.text as [number, number, number, number];
    const [mx, my, ms] = L.moon as [number, number, number];
    const [ax, ay, aw, ah] = L.art as [number, number, number, number];
    const titleSize = fitFontSize(title, { boxWidth: tw, max: L.titleMax, min: 70, maxLines: 2 });

    b.add(backdrop(b, 'bg', `radial-gradient(110% 70% at 50% 100%,${lighten(night, 0.18)} 0%,${night} 55%,${darken(night, 0.5)} 100%)`));
    b.add(
      particles(b, 'stars', {
        count: b.by({ portrait: 46, square: 30, landscape: 40 }),
        shapes: ['dot', 'dot', 'sparkle'],
        colors: ['#ffffff', lighten(gold, 0.4)],
        size: [4, 14],
        area: { x: [0, 100], y: [0, 60] },
        drift: { x: [-5, 5], y: [-5, 5] },
        twinkle: [0.6, 1.6],
        opacity: [0.4, 1],
        z: 1,
      }),
    );
    // Moon.
    b.add(glow(b, 'moonglow', '#fff1c9', mx + ms / 2, my + ms / 2, ms * 3, 0.35));
    b.style(
      `.${b.c('moon')}{position:absolute;left:${b.u(mx)};top:${b.u(my)};width:${b.u(ms)};height:${b.u(ms)};border-radius:50%;z-index:2;` +
        `background:radial-gradient(circle at 35% 35%,#fffaf0 0%,#fbe7c0 55%,#e8c98f 100%);box-shadow:0 0 ${b.u(60)} ${alpha('#fff1c9', 0.6)}}`,
    );
    b.add(`<div class="${b.c('moon')}"></div>`);

    // Still life: candle, book, pomegranates, watermelon (in a 1000x700 art box).
    box(b, 'art', ax, ay, aw, ah, 'z-index:3');
    b.add(glow(b, 'candleglow', '#ffb347', ax + aw * 0.5, ay + ah * 0.2, aw * 0.9, 0.3));
    const pieces: [string, number, number, number, number, string][] = [
      ['book', 12, 42, 40, 30, hafezBook('#4a1022', gold)],
      ['candle', 40, 0, 20, 62, svg('-80 -260 160 270', candle(b.c('cd'), '#fbeed2', 150, b.c('flame')))],
      ['pom', 58, 30, 30, 40, pomegranate(b.c('pm'), '#c8102e')],
      ['half', 70, 52, 28, 40, pomegranateHalf('#b30f2e')],
      ['melon', 4, 64, 44, 30, watermelon()],
    ];
    for (const [name, x, y, w, h] of pieces) b.style(`.${b.c(name)}{position:absolute;left:${x}%;top:${y}%;width:${w}%;height:${h}%}`);
    b.add(`<div class="${b.c('art')}">${pieces.map(([name, , , , , art]) => `<div class="${b.c(name)} ${b.c('piece')}">${art}</div>`).join('')}</div>`);
    b.style(`.${b.c('flame')}{transform-origin:50% 100%;transform-box:fill-box}`);

    centerStack(b, 'stack', tx, ty, tw, th, { gap: 22 });
    b.style(
      `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.25;color:#fff;text-shadow:0 0 ${b.u(30)} ${alpha(red, 0.7)}}` +
        `.${b.c('title-w')}:nth-child(odd){color:${lighten(red, 0.15)}}` +
        `.${b.c('verse')}{font-size:${b.u(L.verse)};line-height:1.75;color:${lighten(gold, 0.35)};font-weight:500}` +
        `.${b.c('sender')}{font-size:${b.u(L.verse * 0.75)};font-weight:700;color:${gold};margin-top:${b.u(10)}}` +
        `.${b.c('orn')}{width:${b.u(260)};height:${b.u(24)}}`,
    );
    const sender = b.text('sender');
    const orn = svg('0 0 260 24', `<path d="M0 12 H100 M160 12 H260" stroke="${gold}" stroke-width="2"/><path d="M130 0 L142 12 L130 24 L118 12 Z" fill="${red}"/><circle cx="108" cy="12" r="4" fill="${gold}"/><circle cx="152" cy="12" r="4" fill="${gold}"/>`);
    b.add(
      `<div class="${b.c('stack')}"><div class="${b.c('title')}">${words(b, title, 'title', { at: 0.5, reveal: 'rise', stagger: 0.15, duration: 0.9 })}</div>` +
        `<div class="${b.c('orn')}">${orn}</div>` +
        (verse ? `<div class="${b.c('verse')}">${words(b, verse, 'verse', { at: 1.4, reveal: 'blur', stagger: 0.09, duration: 0.7 })}</div>` : '') +
        (sender ? `<div class="${b.c('sender')}">${b.t('sender')}</div>` : '') +
        `</div>`,
    );
    b.add(
      particles(b, 'seeds', {
        count: b.by({ portrait: 16, square: 10, landscape: 14 }),
        shapes: ['seed'],
        colors: [red, '#b30f2e'],
        size: [14, 24],
        area: { x: [0, 100], y: [-10, 70] },
        drift: { x: [-20, 20], y: [60, 140] },
        spin: [40, 160],
        opacity: [0.7, 1],
        at: 1.6,
        z: 6,
      }),
    );
    void W;
    void H;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.6 }, 0);
    b.fromTo('moon', { opacity: 0, y: b.px(80) }, { opacity: 1, y: 0, duration: 1.4, ease: 'power2.out' }, 0.1);
    b.fromTo('moonglow', { opacity: 0 }, { opacity: 1, duration: 1.4 }, 0.3);
    b.fromTo('piece', { opacity: 0, y: b.px(120), scale: 0.8 }, { opacity: 1, y: 0, scale: 1, duration: 0.8, ease: 'back.out(1.6)', stagger: 0.12 }, 0.8);
    b.fromTo('candleglow', { opacity: 0 }, { opacity: 1, duration: 1 }, 1.2);
    b.loop('flame', { scaleY: 1.15, scaleX: 0.9 }, 1.2, 0.35);
    b.loop('candleglow', { opacity: 0.7 }, 2.2, 0.8);
    b.fromTo('orn', { opacity: 0, scaleX: 0 }, { opacity: 1, scaleX: 1, duration: 0.7, ease: 'power2.out' }, 1.1);
    if (sender) b.fromTo('sender', { opacity: 0, y: b.px(20) }, { opacity: 1, y: 0, duration: 0.6 }, 2.4);
  },
});
