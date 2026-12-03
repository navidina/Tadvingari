import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, glow, logoOr, particles, words } from '../kit/fx';
import { color, logoParam, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Brand intro: expanding rings, the logo pops in the middle, brand name and slogan follow. */
export const generalIntro = defineScene({
  meta: {
    id: 'scene.general-intro',
    category: 'general',
    nameFa: 'اینترو برند',
    descriptionFa: 'شروع ویدیو با نمایش لوگو، نام برند و شعار روی حلقه‌های متحرک؛ برای ابتدای ریلز و ویدیوهای یوتیوب.',
    tags: ['اینترو', 'شروع', 'لوگو', 'برند', 'معرفی', 'یوتیوب', 'ریلز', 'عمومی'],
    premium: false,
    defaultDuration: 4,
  },
  params: [
    logoParam(),
    text('name', 'نام برند', 'استودیو آفتاب', 30),
    text('slogan', 'شعار', 'هر روز یک ایدهٔ تازه', 50),
    color('bg', 'رنگ پس‌زمینه', '#111827'),
    color('accent', 'رنگ تأکید', '#f97316'),
    color('accent2', 'رنگ دوم', '#38bdf8'),
  ],
  swatch: ['#111827', '#f97316', '#38bdf8', '#ffffff'],
  brandColors: { accent: 0, accent2: 1 },
  build(b) {
    const bg = b.color('bg');
    const accent = b.color('accent');
    const a2 = b.color('accent2');
    const fg = b.on(bg, '#111827', '#ffffff');
    const { W, H } = b.f;
    const cx = W / 2;
    const logoS = b.by({ portrait: 400, square: 280, landscape: 280 });
    const cy = b.by({ portrait: H * 0.4, square: H * 0.4, landscape: H * 0.38 });
    const name = b.text('name');
    const nameSize = fitFontSize(name, { boxWidth: W - 160, max: b.by({ portrait: 150, square: 110, landscape: 120 }), min: 54, maxLines: 2 });

    b.add(backdrop(b, 'bg', `radial-gradient(70% 60% at 50% ${Math.round((cy / H) * 100)}%,${lighten(bg, 0.16)} 0%,${bg} 60%,${darken(bg, 0.4)} 100%)`));
    b.add(glow(b, 'g1', accent, cx - logoS * 0.6, cy, logoS * 3, 0.35));
    b.add(glow(b, 'g2', a2, cx + logoS * 0.6, cy, logoS * 3, 0.3));
    // Expanding rings.
    for (let i = 0; i < 3; i++) {
      const s = logoS * (1.5 + i * 0.75);
      box(b, `ring${i}`, cx - s / 2, cy - s / 2, s, s, `border-radius:50%;border:${b.u(6 - i * 1.5)} solid ${alpha(i % 2 ? a2 : accent, 0.7 - i * 0.18)};z-index:2`);
      b.add(`<div class="${b.c(`ring${i}`)}"></div>`);
    }
    // Arc sweeps (conic) around the logo.
    const arcS = logoS * 1.3;
    box(b, 'arc', cx - arcS / 2, cy - arcS / 2, arcS, arcS, `border-radius:50%;z-index:3;background:conic-gradient(from 0deg,${accent} 0 25%,transparent 25% 50%,${a2} 50% 75%,transparent 75%);-webkit-mask:radial-gradient(circle,transparent 62%,#000 63%);mask:radial-gradient(circle,transparent 62%,#000 63%)`);
    b.add(`<div class="${b.c('arc')}"></div>`);

    const logoUrl = b.logo();
    box(b, 'logo-w', cx - logoS / 2, cy - logoS / 2, logoS, logoS, `z-index:4;border-radius:50%;background:#fff;box-shadow:0 ${b.u(20)} ${b.u(60)} ${alpha('#000000', 0.4)};overflow:hidden`);
    b.style(`.${b.c('logo')}{position:absolute;inset:14%;border-radius:0}`);
    // Without a logo, show a gradient sparkle emblem (an isolated Persian initial reads poorly).
    const emblem = `<svg viewBox="-60 -60 120 120" width="100%" height="100%"><path fill="${accent}" d="M0 -46 C5 -12 12 -5 46 0 C12 5 5 12 0 46 C-5 12 -12 5 -46 0 C-12 -5 -5 -12 0 -46 Z"/><circle r="8" cx="30" cy="-30" fill="${a2}"/><circle r="5" cx="-30" cy="32" fill="${accent}"/></svg>`;
    b.style(`.${b.c('mono')}{position:absolute;inset:16%}`);
    b.add(`<div class="${b.c('logo-w')}">${logoUrl ? logoOr(b, 'logo', logoUrl, '', bg, '#fff') : `<div class="${b.c('mono')}">${emblem}</div>`}</div>`);

    const ty = cy + logoS / 2 + b.by({ portrait: 170, square: 70, landscape: 60 });
    b.style(
      `.${b.c('text')}{position:absolute;left:${b.u(80)};width:${b.u(W - 160)};top:${b.u(ty)};display:flex;flex-direction:column;align-items:center;gap:${b.u(14)};text-align:center;z-index:5}` +
        `.${b.c('name')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(nameSize)};line-height:1.25;color:${fg}}` +
        `.${b.c('slogan')}{font-size:${b.u(b.by({ portrait: 58, square: 40, landscape: 42 }))};font-weight:600;color:${alpha(fg, 0.75)};letter-spacing:0}` +
        `.${b.c('bar')}{width:${b.u(220)};height:${b.u(8)};border-radius:99px;background:linear-gradient(90deg,${a2},${accent})}`,
    );
    const slogan = b.text('slogan');
    b.add(
      `<div class="${b.c('text')}"><div class="${b.c('name')}">${words(b, name, 'name', { at: 1.1, reveal: 'blur', stagger: 0.12, duration: 0.6 })}</div><div class="${b.c('bar')}"></div>${
        slogan ? `<div class="${b.c('slogan')}">${b.t('slogan')}</div>` : ''
      }</div>`,
    );
    b.add(
      particles(b, 'spark', {
        count: b.by({ portrait: 18, square: 14, landscape: 18 }),
        shapes: ['sparkle', 'dot'],
        colors: [accent, a2, '#ffffff'],
        size: [8, 22],
        drift: { x: [-30, 30], y: [-50, 0] },
        opacity: [0.4, 1],
        twinkle: [0.6, 1.4],
        at: 0.6,
        z: 1,
      }),
    );

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo(['g1', 'g2'], { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 1.2, ease: 'power2.out' }, 0);
    b.fromTo(['ring0', 'ring1', 'ring2'], { opacity: 0, scale: 0.2 }, { opacity: 1, scale: 1, duration: 1, ease: 'expo.out', stagger: 0.12 }, 0.15);
    b.loop(['ring0', 'ring1', 'ring2'], { scale: 1.06 }, 1.3, 1.2);
    b.fromTo('arc', { opacity: 0, rotation: -180, scale: 0.6 }, { opacity: 1, rotation: 0, scale: 1, duration: 0.9, ease: 'power3.out' }, 0.25);
    b.drift('arc', { rotation: 0 }, { rotation: 240 }, 1.15);
    b.fromTo('logo-w', { opacity: 0, scale: 0, rotation: -30 }, { opacity: 1, scale: 1, rotation: 0, duration: 0.8, ease: 'back.out(2)' }, 0.45);
    b.fromTo('bar', { scaleX: 0 }, { scaleX: 1, duration: 0.6, ease: 'power3.out' }, 1.5);
    if (slogan) b.fromTo('slogan', { opacity: 0, y: b.px(24) }, { opacity: 1, y: 0, duration: 0.5 }, 1.7);
  },
});
