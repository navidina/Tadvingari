import { giftBox, giftLid } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, burst, centerStack, glow, words } from '../kit/fx';
import { color, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Unboxing intro: a gift box shakes, the lid pops, light rays and confetti burst out. */
export const shopUnboxingIntro = defineScene({
  meta: {
    id: 'scene.shop-unboxing-intro',
    category: 'shop',
    nameFa: 'اینترو آنباکسینگ',
    descriptionFa: 'شروع جذاب ویدیوی آنباکس: جعبهٔ کادو می‌لرزد، درش باز می‌شود و نور و کاغذ رنگی بیرون می‌پاشد.',
    tags: ['آنباکسینگ', 'آنباکس', 'جعبه', 'کادو', 'اینترو', 'محصول', 'فروشگاه', 'معرفی'],
    premium: true,
    defaultDuration: 5,
  },
  params: [
    text('kicker', 'متن کوچک', 'آنباکسینگ', 24),
    text('title', 'عنوان', 'ببینیم توی جعبه چیه؟', 40),
    text('handle', 'آیدی پیج', '@yourshop', 30),
    color('bg', 'رنگ پس‌زمینه', '#3a1c71'),
    color('box', 'رنگ جعبه', '#ff5e7e'),
    color('ribbon', 'رنگ روبان', '#ffd23f'),
  ],
  swatch: ['#3a1c71', '#ff5e7e', '#ffd23f', '#ffffff'],
  brandColors: { bg: 0, box: 1 },
  build(b) {
    const bg = b.color('bg');
    const boxC = b.color('box');
    const ribbon = b.color('ribbon');
    const { W, H } = b.f;
    const L = b.by({
      portrait: { box: [W / 2, 1300, 600], text: [80, 160, 920, 620] },
      square: { box: [W / 2 - 230, 690, 420], text: [560, 100, 470, 880] },
      landscape: { box: [560, 720, 520], text: [1000, 140, 820, 800] },
    });
    const [bxC, byB, bw] = L.box as [number, number, number];
    const [tx, ty, tw, th] = L.text as [number, number, number, number];
    const bh = bw * (170 / 220);
    const lidW = bw * (240 / 220);
    const lidH = lidW * (130 / 240);
    const openAt = b.at(1.6);
    const title = b.text('title');
    const titleSize = fitFontSize(title, { boxWidth: tw, max: b.by({ portrait: 120, square: 76, landscape: 100 }), min: 48, maxLines: 2 });
    const portrait = b.f.portrait;

    b.add(backdrop(b, 'bg', `radial-gradient(80% 60% at ${portrait ? '50% 65%' : '30% 60%'},${lighten(bg, 0.25)} 0%,${bg} 55%,${darken(bg, 0.5)} 100%)`));
    // Light rays behind the box (conic gradient wedge fan).
    const rs = bw * 3.2;
    box(b, 'rays', bxC - rs / 2, byB - bh * 0.1 - rs / 2, rs, rs, `border-radius:50%;z-index:1;opacity:0;background:repeating-conic-gradient(${alpha(ribbon, 0.32)} 0deg 9deg,transparent 9deg 22deg);` + `-webkit-mask:radial-gradient(circle,#000 20%,transparent 70%);mask:radial-gradient(circle,#000 20%,transparent 70%)`);
    b.add(`<div class="${b.c('rays')}"></div>`);
    b.add(glow(b, 'glow', ribbon, bxC, byB - bh * 0.2, bw * 2, 0.5));
    b.style(`.${b.c('glow')}{opacity:0}`);
    // Box + lid.
    box(b, 'boxw', bxC - bw / 2, byB - bh, bw, bh, 'z-index:3');
    box(b, 'lid', bxC - lidW / 2, byB - bh - lidH * 0.66, lidW, lidH, 'z-index:4;transform-origin:50% 100%');
    b.add(`<div class="${b.c('boxw')}">${giftBox(b.c('gb'), boxC, ribbon)}</div><div class="${b.c('lid')}">${giftLid(b.c('gl'), boxC, ribbon)}</div>`);
    b.add(burst(b, 'confetti', { count: b.by({ portrait: 40, square: 28, landscape: 36 }), colors: [ribbon, '#ffffff', boxC, '#7bdff2'], x: bxC, y: byB - bh, radius: bw * 1.3, size: [14, 28], atAbs: openAt + 0.05 }));

    centerStack(b, 'stack', tx, ty, tw, th, { gap: 18, align: portrait ? 'center' : 'start' });
    b.style(
      `.${b.c('kicker')}{font-size:${b.u(b.by({ portrait: 52, square: 36, landscape: 44 }))};font-weight:800;color:${ribbon};letter-spacing:0}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.3;color:#fff;text-wrap:balance}` +
        `.${b.c('handle')}{direction:ltr;unicode-bidi:isolate;font-size:${b.u(b.by({ portrait: 44, square: 32, landscape: 38 }))};font-weight:700;color:#fff;background:${alpha('#ffffff', 0.14)};padding:${b.u(8)} ${b.u(26)};border-radius:999px;border:${b.u(2)} solid ${alpha('#ffffff', 0.3)}}`,
    );
    const kicker = b.text('kicker');
    const handle = b.text('handle');
    b.add(
      `<div class="${b.c('stack')}">${kicker ? `<div class="${b.c('kicker')}">${b.t('kicker')}</div>` : ''}<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.4, reveal: 'rise', stagger: 0.1 })}</div>${
        handle ? `<div class="${b.c('handle')}">${b.t('handle')}</div>` : ''
      }</div>`,
    );
    void W;
    void H;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo(['boxw', 'lid'], { y: b.px(500), opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, ease: 'back.out(1.4)' }, 0.1);
    // Shake.
    b.to(['boxw', 'lid'], { rotation: 4, duration: 0.07, repeat: 7, yoyo: true, ease: 'sine.inOut' }, 0.9, false);
    b.toAbs(['boxw', 'lid'], { rotation: 0, duration: 0.05 }, openAt - 0.1);
    // Lid pops off.
    b.toAbs('lid', { y: -b.px(bh * 1.6), x: b.px(bw * 0.5), rotation: 35, opacity: 0, duration: 0.8, ease: 'power2.out' }, openAt);
    b.fromToAbs('rays', { opacity: 0, scale: 0.3 }, { opacity: 1, scale: 1, duration: 0.6, ease: 'power3.out' }, openAt);
    b.drift('rays', { rotation: 0 }, { rotation: 30 }, 1.6);
    b.toAbs('glow', { opacity: 1, duration: 0.4 }, openAt);
    b.toAbs('boxw', { scale: 1.06, duration: 0.15, yoyo: true, repeat: 1 }, openAt);
    if (kicker) b.fromTo('kicker', { opacity: 0, y: -b.px(20) }, { opacity: 1, y: 0, duration: 0.5 }, 0.2);
    if (handle) b.fromTo('handle', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(2)' }, 2.0);
  },
});
