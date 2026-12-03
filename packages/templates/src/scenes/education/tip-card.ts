import { bulb } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, glow, particles, words } from '../kit/fx';
import { color, text, textarea } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Tip card: a notebook-paper card with a glowing bulb, a "tip" chip and the tip text. */
export const eduTipCard = defineScene({
  meta: {
    id: 'scene.edu-tip-card',
    category: 'education',
    nameFa: 'کارت نکته',
    descriptionFa: 'کارت «نکتهٔ آموزشی» با لامپ روشن‌شونده و کاغذ دفترچه‌ای؛ مناسب پست‌ها و استوری‌های آموزشی کوتاه.',
    tags: ['آموزشی', 'نکته', 'ترفند', 'آموزش', 'دانستنی', 'کارت', 'استوری', 'لامپ'],
    premium: false,
    defaultDuration: 6,
  },
  params: [
    text('chip', 'برچسب', 'نکتهٔ طلایی', 20),
    text('title', 'عنوان', 'میانبر ذخیره در همه برنامه‌ها', 50),
    textarea('tip', 'متن نکته', 'به‌جای رفتن به منوی فایل، کافی است کلیدهای کنترل و S را با هم بزنید تا کارتان در یک لحظه ذخیره شود.', 180),
    text('handle', 'آیدی پیج', '@yourpage', 30),
    color('bg', 'رنگ پس‌زمینه', '#ffcf3f'),
    color('ink', 'رنگ متن', '#1d2440'),
    color('accent', 'رنگ تأکید', '#ff5a5f'),
  ],
  swatch: ['#ffcf3f', '#1d2440', '#ff5a5f', '#fffdf6'],
  brandColors: { bg: 0, accent: 1 },
  build(b) {
    const bg = b.color('bg');
    const ink = b.color('ink');
    const accent = b.color('accent');
    const { W, H } = b.f;
    const L = b.by({
      portrait: { card: [90, 470, 900, 1180], bulb: [W / 2, 300, 300], titleMax: 84, tipMax: 66, pad: 70 },
      square: { card: [210, 150, 790, 820], bulb: [110, 190, 190], titleMax: 64, tipMax: 50, pad: 56 },
      landscape: { card: [560, 110, 1220, 860], bulb: [290, 470, 380], titleMax: 72, tipMax: 56, pad: 64 },
    });
    const [cx, cy, cw, ch] = L.card as [number, number, number, number];
    const [bx, by, bs] = L.bulb as [number, number, number];
    const inner = cw - L.pad * 2;
    const title = b.text('title');
    const tip = b.text('tip');
    const titleSize = fitFontSize(title, { boxWidth: inner, max: L.titleMax, min: 40, maxLines: 2 });
    // Tip text: the largest size whose wrapped lines fit the ruled area under the title.
    const titleLines = Math.max(1, Math.ceil((title.length * 0.47 * titleSize) / inner));
    const ruledH = ch - L.pad * 2.4 - (titleLines * titleSize * 1.35 + L.titleMax * 0.55 * 1.8 + 60);
    let tipSize = L.tipMax;
    while (tipSize > 26 && Math.ceil((tip.length * 0.42 * tipSize) / inner) * tipSize * 1.75 > ruledH) tipSize -= 2;
    const lineH = tipSize * 1.75;

    b.add(backdrop(b, 'bg', `radial-gradient(80% 60% at 50% 30%,${lighten(bg, 0.2)} 0%,${bg} 60%,${darken(bg, 0.12)} 100%)`));
    b.add(backdrop(b, 'dots', `radial-gradient(${alpha(ink, 0.12)} ${b.u(4)},transparent ${b.u(5)}) 0 0/${b.u(46)} ${b.u(46)}`));
    b.add(glow(b, 'halo', '#ffffff', bx, by, bs * 2.4, 0.8));
    b.style(`.${b.c('halo')}{opacity:0;z-index:2}`);
    box(b, 'bulb', bx - bs / 2, by - (bs * 160) / 120 / 2, bs, (bs * 160) / 120, 'z-index:3');
    b.add(`<div class="${b.c('bulb')}">${bulb(accent)}</div>`);

    // Paper card: ruled lines aligned to the tip line height, red margin rule on the right (RTL).
    b.style(
      `.${b.c('card')}{position:absolute;left:${b.u(cx)};top:${b.u(cy)};width:${b.u(cw)};height:${b.u(ch)};z-index:4}` +
        `.${b.c('paper')}{position:absolute;inset:0;border-radius:${b.u(36)};background:#fffdf6;box-shadow:0 ${b.u(30)} ${b.u(60)} ${alpha(darken(bg, 0.6), 0.35)},${b.u(14)} ${b.u(14)} 0 ${alpha(ink, 0.9)};overflow:hidden}` +
        `.${b.c('margin')}{position:absolute;top:0;bottom:0;right:${b.u(L.pad * 0.55)};width:${b.u(4)};background:${alpha(accent, 0.5)}}` +
        `.${b.c('content')}{position:absolute;left:${b.u(L.pad)};right:${b.u(L.pad)};top:${b.u(L.pad * 0.9)};bottom:${b.u(L.pad)};display:flex;flex-direction:column;align-items:flex-start;gap:${b.u(22)};text-align:right}` +
        `.${b.c('chip')}{display:inline-flex;align-items:center;gap:${b.u(12)};font-size:${b.u(L.titleMax * 0.55)};font-weight:800;color:#fff;background:${accent};padding:${b.u(8)} ${b.u(26)};border-radius:999px}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.35;color:${ink}}` +
        `.${b.c('hl')}{position:relative;display:inline}` +
        // Ruled lines live on the tip block itself so they always sit under the text baselines.
        `.${b.c('tip')}{flex:1;align-self:stretch;font-size:${b.u(tipSize)};line-height:${b.u(lineH)};font-weight:500;color:${alpha(ink, 0.88)};` +
        `background:repeating-linear-gradient(180deg,transparent 0 ${b.u(lineH - 3)},${alpha('#7fb2e5', 0.45)} ${b.u(lineH - 3)} ${b.u(lineH)})}` +
        `.${b.c('handle')}{position:absolute;left:${b.u(L.pad)};bottom:${b.u(L.pad * 0.6)};direction:ltr;font-size:${b.u(L.titleMax * 0.45)};font-weight:700;color:${alpha(ink, 0.55)}}` +
        `.${b.c('tape')}{position:absolute;top:${b.u(-26)};left:50%;width:${b.u(200)};height:${b.u(56)};margin-left:${b.u(-100)};background:${alpha('#ffffff', 0.7)};border:${b.u(2)} solid ${alpha(ink, 0.08)};z-index:2}`,
    );
    const chip = b.text('chip');
    const handle = b.text('handle');
    b.add(
      `<div class="${b.c('card')}"><div class="${b.c('paper')}"><div class="${b.c('margin')}"></div></div>` +
        `<div class="${b.c('tape')}"></div>` +
        `<div class="${b.c('content')}">${chip ? `<div class="${b.c('chip')}">${b.t('chip')}</div>` : ''}` +
        (title ? `<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.9, reveal: 'rise', stagger: 0.08, duration: 0.6 })}</div>` : '') +
        (tip ? `<div class="${b.c('tip')}">${words(b, tip, 'tip', { at: 1.5, reveal: 'blur', stagger: 0.045, duration: 0.5 })}</div>` : '') +
        `</div>${handle ? `<div class="${b.c('handle')}">${b.t('handle')}</div>` : ''}</div>`,
    );
    b.add(
      particles(b, 'spark', {
        count: b.by({ portrait: 12, square: 8, landscape: 10 }),
        shapes: ['sparkle', 'dot'],
        colors: ['#ffffff', accent, ink],
        size: [14, 34],
        drift: { x: [-20, 20], y: [-40, 10] },
        opacity: [0.5, 1],
        twinkle: [0.8, 1.6],
        z: 1,
      }),
    );
    void W;
    void H;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo('bulb', { opacity: 0, y: -b.px(200), rotation: 25 }, { opacity: 1, y: 0, rotation: 0, duration: 0.9, ease: 'elastic.out(1,0.55)' }, 0.1);
    b.fromTo('halo', { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.25, ease: 'power2.out' }, 0.8);
    b.loop('halo', { opacity: 0.55, scale: 0.9 }, 1.1, 0.9);
    b.loop('bulb', { rotation: -6 }, 1.0, 1.4);
    b.fromTo('card', { opacity: 0, y: b.px(260), rotation: 4 }, { opacity: 1, y: 0, rotation: 0, duration: 0.8, ease: 'power4.out' }, 0.3);
    if (chip) b.fromTo('chip', { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(2.6)' }, 0.7);
    if (handle) b.fromTo('handle', { opacity: 0 }, { opacity: 1, duration: 0.5 }, 2.4);
  },
});
