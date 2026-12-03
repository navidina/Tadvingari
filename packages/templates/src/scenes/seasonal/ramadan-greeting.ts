import { crescent, girihPattern, lantern, mosqueSkyline } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, centerStack, glow, logoOr, particles, words } from '../kit/fx';
import { color, logoParam, text, textarea } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Ramadan greeting: midnight-blue sky, girih pattern, swinging lanterns and crescent. */
export const ramadanGreeting = defineScene({
  meta: {
    id: 'scene.ramadan-greeting',
    category: 'occasion',
    occasion: 'ramadan',
    nameFa: 'حلول ماه رمضان',
    descriptionFa: 'تبریک ماه مبارک رمضان با فانوس‌های آویزان، هلال ماه، نقوش هندسی و افق مسجد.',
    tags: ['رمضان', 'ماه رمضان', 'ماه مبارک', 'تبریک', 'افطار', 'فانوس', 'هلال', 'مذهبی'],
    premium: false,
    defaultDuration: 7,
  },
  params: [
    text('kicker', 'متن کوچک', 'حلول ماه مبارک', 30),
    text('title', 'عنوان', 'رمضان کریم', 24),
    textarea('message', 'پیام', 'التماس دعا', 90),
    logoParam(),
    text('brandName', 'نام (در نبود لوگو)', '', 30),
    color('sky', 'رنگ آسمان', '#0c1b3d'),
    color('gold', 'رنگ طلایی', '#e9b949'),
  ],
  swatch: ['#0c1b3d', '#e9b949', '#ff9f43', '#1d3a6e'],
  brandColors: { sky: 0, gold: 1 },
  build(b) {
    const sky = b.color('sky');
    const gold = b.color('gold');
    const { W, H } = b.f;
    const title = b.text('title');
    const tw = b.by({ portrait: 880, square: 760, landscape: 1000 });
    const titleSize = fitFontSize(title, { boxWidth: tw, max: b.by({ portrait: 230, square: 150, landscape: 170 }), min: 70, maxLines: 2 });

    b.add(backdrop(b, 'bg', `radial-gradient(90% 70% at 50% 35%,${lighten(sky, 0.16)} 0%,${sky} 55%,${darken(sky, 0.55)} 100%)`));
    b.add(backdrop(b, 'girih', girihPattern(gold, 0.13, 150), `background-size:${b.u(150)} ${b.u(150)}`));
    b.add(
      particles(b, 'stars', {
        count: b.by({ portrait: 34, square: 24, landscape: 30 }),
        shapes: ['dot', 'sparkle'],
        colors: ['#ffffff', lighten(gold, 0.4)],
        size: [5, 16],
        area: { x: [0, 100], y: [0, 70] },
        drift: { x: [-4, 4], y: [-4, 4] },
        twinkle: [0.6, 1.6],
        opacity: [0.5, 1],
        z: 1,
      }),
    );
    // Crescent.
    const cs = b.by({ portrait: 300, square: 220, landscape: 250 });
    const cpos = b.by({ portrait: [W / 2 - cs / 2, 250], square: [W / 2 - cs / 2, 60], landscape: [W / 2 - cs / 2, 50] });
    b.add(glow(b, 'cglow', '#fff4c2', cpos[0]! + cs / 2, cpos[1]! + cs / 2, cs * 2.4, 0.3));
    box(b, 'moon', cpos[0]!, cpos[1]!, cs, cs, 'z-index:3');
    b.add(`<div class="${b.c('moon')}">${crescent(b.c('cr'), gold)}</div>`);

    // Lanterns hanging from the top edge.
    const lw = b.by({ portrait: 150, square: 110, landscape: 120 });
    const lanterns: [number, number, string][] = b.by({
      portrait: [
        [90, 0.9, '#ff9f43'],
        [250, 0.65, '#ffd166'],
        [760, 0.7, '#ffd166'],
        [890, 1, '#ff9f43'],
      ],
      square: [
        [60, 0.8, '#ff9f43'],
        [190, 0.55, '#ffd166'],
        [790, 0.6, '#ffd166'],
        [910, 0.85, '#ff9f43'],
      ],
      landscape: [
        [140, 0.9, '#ff9f43'],
        [330, 0.6, '#ffd166'],
        [1460, 0.65, '#ffd166'],
        [1650, 0.9, '#ff9f43'],
      ],
    });
    lanterns.forEach(([x, drop, glass], i) => {
      const lh = lw * (400 / 120);
      const top = -lh * (1 - drop) * 0.75;
      box(b, `lan${i}`, x, top, lw, lh, `z-index:4;transform-origin:50% 0%`);
      b.add(`<div class="${b.c(`lan${i}`)} ${b.c('lan')}">${lantern(b.c(`lg${i}`), gold, glass)}</div>`);
      b.fromTo(`lan${i}`, { y: -b.px(lh), rotation: 0 }, { y: 0, rotation: 0, duration: 1.2, ease: 'bounce.out' }, 0.2 + i * 0.12);
    });
    // Gentle swing once the drop has settled.
    lanterns.forEach((_, i) => {
      const amp = i % 2 ? 4 : -4;
      b.to(`lan${i}`, { rotation: amp, duration: 1.4, ease: 'sine.inOut', repeat: Math.max(0, Math.floor((b.D - 1.8) / 1.4) - 1), yoyo: true }, 1.6 + i * 0.1, false);
    });

    // Skyline.
    const sh = b.by({ portrait: 360, square: 230, landscape: 260 });
    box(b, 'sky', 0, H - sh, W, sh, 'z-index:2');
    b.style(`.${b.c('sky')} svg{width:100%;height:100%}`);
    b.add(`<div class="${b.c('sky')}">${mosqueSkyline(lighten(sky, 0.12)).replace('preserveAspectRatio="xMidYMid meet"', 'preserveAspectRatio="none"')}</div>`);

    const top = b.by({ portrait: 560, square: 280, landscape: 300 });
    centerStack(b, 'stack', (W - tw) / 2, top, tw, H - top - sh, { gap: 14 });
    b.style(
      `.${b.c('kicker')}{font-size:${b.u(b.by({ portrait: 66, square: 44, landscape: 50 }))};font-weight:700;color:${lighten(gold, 0.3)}}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.2;` +
        `background:linear-gradient(180deg,${lighten(gold, 0.55)},${gold} 60%,${darken(gold, 0.2)});-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;filter:drop-shadow(0 ${b.u(4)} ${b.u(14)} rgba(0,0,0,.4))}` +
        `.${b.c('msg')}{font-size:${b.u(b.by({ portrait: 58, square: 40, landscape: 44 }))};color:${alpha('#ffffff', 0.9)};font-weight:500;line-height:1.7}` +
        `.${b.c('logo')}{width:${b.u(b.by({ portrait: 200, square: 130, landscape: 140 }))};height:${b.u(b.by({ portrait: 110, square: 80, landscape: 84 }))};margin-top:${b.u(16)}}` +
        `.${b.c('logo')}:not([role]){width:auto;height:auto;padding:${b.u(10)} ${b.u(30)};font-size:${b.u(36)}}`,
    );
    const kicker = b.text('kicker');
    const msg = b.text('message');
    const logo = logoOr(b, 'logo', b.logo(), b.text('brandName'), sky, gold);
    b.add(
      `<div class="${b.c('stack')}">${kicker ? `<div class="${b.c('kicker')}">${b.t('kicker')}</div>` : ''}<div class="${b.c('title')}">${b.t('title')}</div>` +
        (msg ? `<div class="${b.c('msg')}">${words(b, msg, 'msg', { at: 1.6, reveal: 'blur', stagger: 0.08 })}</div>` : '') +
        (logo ? `<div class="${b.c('logo-w')}">${logo}</div>` : '') +
        `</div>`,
    );

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0);
    b.drift('girih', { y: 0 }, { y: -b.px(60) });
    b.fromTo('moon', { opacity: 0, scale: 0.5, rotation: -40 }, { opacity: 1, scale: 1, rotation: 0, duration: 1.2, ease: 'back.out(1.5)' }, 0.3);
    b.fromTo('cglow', { opacity: 0 }, { opacity: 1, duration: 1.4 }, 0.5);
    b.fromTo('sky', { y: b.px(sh) }, { y: 0, duration: 1, ease: 'power3.out' }, 0.1);
    if (kicker) b.fromTo('kicker', { opacity: 0, y: b.px(20) }, { opacity: 1, y: 0, duration: 0.6 }, 0.8);
    b.fromTo('title', { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.9, ease: 'back.out(1.7)' }, 1.0);
    if (logo) b.fromTo('logo-w', { opacity: 0, y: b.px(20) }, { opacity: 1, y: 0, duration: 0.6 }, 2.2);
  },
});
