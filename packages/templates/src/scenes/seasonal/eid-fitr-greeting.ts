import { archFrame, crescent, star } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, centerStack, glow, logoOr, particles, words } from '../kit/fx';
import { color, logoParam, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Eid al-Fitr greeting: emerald arch, golden crescent and hanging stars, celebratory sparkles. */
export const eidFitrGreeting = defineScene({
  meta: {
    id: 'scene.eid-fitr-greeting',
    category: 'occasion',
    occasion: 'eid_fitr',
    nameFa: 'تبریک عید سعید فطر',
    descriptionFa: 'کارت تبریک عید فطر با طاق‌نمای ایرانی، هلال طلایی، ستاره‌های آویزان و نام کسب‌وکار.',
    tags: ['عید فطر', 'فطر', 'رمضان', 'تبریک', 'عید', 'هلال', 'مذهبی', 'جشن'],
    premium: false,
    defaultDuration: 6,
  },
  params: [
    text('title', 'عنوان', 'عید سعید فطر مبارک', 30),
    text('subtitle', 'پیام', 'طاعاتتان قبول', 60),
    logoParam(),
    text('brandName', 'نام فرستنده', '', 30),
    color('bg', 'رنگ پس‌زمینه', '#0b5d4b'),
    color('gold', 'رنگ طلایی', '#f2c45a'),
  ],
  swatch: ['#0b5d4b', '#f2c45a', '#ffffff', '#083d32'],
  brandColors: { bg: 0, gold: 1 },
  build(b) {
    const bg = b.color('bg');
    const gold = b.color('gold');
    const { W, H } = b.f;
    const title = b.text('title');
    const A = b.by({ portrait: [130, 230, 820, 1460], square: [250, 60, 580, 960], landscape: [610, 50, 700, 1000] });
    const [ax, ay, aw, ah] = A as [number, number, number, number];
    const tw = aw - 120;
    const titleSize = fitFontSize(title, { boxWidth: tw, max: b.by({ portrait: 150, square: 100, landscape: 110 }), min: 54, maxLines: 3 });

    b.add(backdrop(b, 'bg', `radial-gradient(80% 60% at 50% 45%,${lighten(bg, 0.18)} 0%,${bg} 55%,${darken(bg, 0.5)} 100%)`));
    // Arch panel.
    b.style(
      `.${b.c('panel')}{position:absolute;left:${b.u(ax + 14)};top:${b.u(ay + 14)};width:${b.u(aw - 28)};height:${b.u(ah - 14)};` +
        `clip-path:path("${archClip(b.px(aw - 28), b.px(ah - 14))}");background:linear-gradient(180deg,${alpha(darken(bg, 0.35), 0.75)},${alpha(darken(bg, 0.15), 0.5)});z-index:1}`,
    );
    b.add(`<div class="${b.c('panel')}"></div>`);
    box(b, 'arch', ax, ay, aw, ah, 'z-index:2');
    b.add(`<div class="${b.c('arch')}">${archFrame(gold, 0.9)}</div>`);
    b.add(glow(b, 'glow', gold, ax + aw / 2, ay + ah * 0.32, aw * 1.1, 0.25));

    // Crescent at the top of the arch.
    const cs = aw * 0.34;
    box(b, 'moon', ax + aw / 2 - cs / 2, ay + ah * 0.1, cs, cs, 'z-index:3');
    b.add(`<div class="${b.c('moon')}">${crescent(b.c('cr'), gold)}</div>`);
    // Hanging stars on strings.
    const hs: [number, number, number][] = b.by({
      portrait: [
        [40, 340, 70],
        [1000, 260, 60],
        [80, 760, 50],
        [970, 720, 54],
      ],
      square: [
        [80, 300, 60],
        [930, 240, 56],
        [140, 620, 44],
        [900, 600, 46],
      ],
      landscape: [
        [220, 360, 76],
        [1640, 300, 70],
        [420, 600, 54],
        [1440, 560, 56],
      ],
    });
    hs.forEach(([x, len, s], i) => {
      b.style(`.${b.c(`hs${i}`)}{position:absolute;left:${b.u(x - s / 2)};top:0;width:${b.u(s)};height:${b.u(len + s)};transform-origin:50% 0%;z-index:3}` + `.${b.c(`hs${i}`)} i{position:absolute;left:50%;top:0;width:${b.u(2)};height:${b.u(len)};background:${alpha(gold, 0.7)}}` + `.${b.c(`hs${i}`)} b{position:absolute;left:0;top:${b.u(len - s * 0.1)};width:${b.u(s)};height:${b.u(s)}}`);
      b.add(`<div class="${b.c(`hs${i}`)} ${b.c('hs')}"><i></i><b>${star(i % 2 ? '#ffffff' : gold)}</b></div>`);
      b.fromTo(`hs${i}`, { y: -b.px(len + s), rotation: 0 }, { y: 0, rotation: 0, duration: 1.1, ease: 'bounce.out' }, 0.3 + i * 0.1);
      b.to(`hs${i}`, { rotation: i % 2 ? 5 : -5, duration: 1.3, ease: 'sine.inOut', repeat: Math.max(0, Math.floor((b.D - 1.8) / 1.3) - 1), yoyo: true }, 1.5 + i * 0.1, false);
    });

    const ty = ay + ah * 0.1 + cs + 20;
    centerStack(b, 'stack', ax + 60, ty, tw, ay + ah - ty - 60, { gap: 20, z: 4 });
    b.style(
      `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.3;color:#fff;text-wrap:balance;text-shadow:0 ${b.u(6)} ${b.u(20)} rgba(0,0,0,.3)}` +
        `.${b.c('sub')}{font-size:${b.u(b.by({ portrait: 54, square: 38, landscape: 42 }))};font-weight:600;color:${gold}}` +
        `.${b.c('logo')}{width:${b.u(160)};height:${b.u(90)}}.${b.c('logo')}:not([role]){width:auto;height:auto;padding:${b.u(8)} ${b.u(26)};font-size:${b.u(34)}}`,
    );
    const sub = b.text('subtitle');
    const logo = logoOr(b, 'logo', b.logo(), b.text('brandName'), darken(bg, 0.4), gold);
    b.add(
      `<div class="${b.c('stack')}"><div class="${b.c('title')}">${words(b, title, 'title', { at: 0.9, reveal: 'rise', stagger: 0.12 })}</div>` +
        (sub ? `<div class="${b.c('sub')}">${words(b, sub, 'sub', { at: 1.6, reveal: 'blur', stagger: 0.08 })}</div>` : '') +
        (logo ? `<div class="${b.c('logo-w')}">${logo}</div>` : '') +
        `</div>`,
    );
    b.add(
      particles(b, 'spark', {
        count: b.by({ portrait: 24, square: 16, landscape: 22 }),
        shapes: ['sparkle', 'dot', 'confetti'],
        colors: [gold, '#ffffff', lighten(gold, 0.4)],
        size: [10, 26],
        drift: { x: [-20, 20], y: [40, 120] },
        twinkle: [0.5, 1.2],
        spin: [60, 200],
        opacity: [0.6, 1],
        at: 0.6,
        z: 5,
      }),
    );
    void W;
    void H;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0);
    b.fromTo(['panel', 'arch'], { opacity: 0, y: b.px(120) }, { opacity: 1, y: 0, duration: 1, ease: 'power3.out', stagger: 0.1 }, 0.1);
    b.fromTo('moon', { opacity: 0, scale: 0, rotation: -90 }, { opacity: 1, scale: 1, rotation: 0, duration: 1, ease: 'back.out(1.8)' }, 0.5);
    b.loop('moon', { y: -b.px(10) }, 1.6, 1.4);
    if (logo) b.fromTo('logo-w', { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(2)' }, 2.2);
  },
});

/** CSS clip-path for the inside of `archFrame` scaled to w×h px (viewBox 600×900, open bottom). */
function archClip(w: number, h: number): string {
  const sx = w / 600;
  const sy = h / 900;
  const p = (x: number, y: number) => `${Math.round(x * sx * 10) / 10} ${Math.round(y * sy * 10) / 10}`;
  return `M ${p(40, 900)} L ${p(40, 340)} C ${p(40, 200)} ${p(180, 120)} ${p(300, 30)} C ${p(420, 120)} ${p(560, 200)} ${p(560, 340)} L ${p(560, 900)} Z`;
}
