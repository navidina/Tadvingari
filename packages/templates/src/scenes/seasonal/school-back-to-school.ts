import { apple, backpack, notebook, paperPattern, pencil, ruler, svg } from '../kit/art';
import { alpha, darken } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, badge, box, centerStack, cta, particles, words } from '../kit/fx';
import { color, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Back-to-school sale: notebook paper, doodled underline and stationery that pops in. */
export const schoolBackToSchool = defineScene({
  meta: {
    id: 'scene.school-back-to-school',
    category: 'occasion',
    occasion: 'school_reopening',
    nameFa: 'بازگشت به مدرسه',
    descriptionFa: 'تبلیغ فروش لوازم‌التحریر و کیف و کتاب در فصل بازگشایی مدارس با طرح کاغذ دفتر و وسایل مدرسه.',
    tags: ['بازگشایی مدارس', 'مدرسه', 'مهر', 'لوازم التحریر', 'تخفیف', 'دانش‌آموز', 'کیف', 'حراج'],
    premium: false,
    defaultDuration: 7,
  },
  params: [
    text('title', 'عنوان', 'بازگشت به مدرسه', 28),
    text('subtitle', 'توضیح', 'همهٔ لوازم‌التحریر با تخفیف ویژه', 60),
    text('badge', 'برچسب', '۲۰٪', 8),
    text('badgeSmall', 'زیر برچسب', 'تخفیف', 12),
    text('cta', 'دکمه', 'مشاهدهٔ محصولات', 28),
    color('paper', 'رنگ کاغذ', '#fffdf5'),
    color('ink', 'رنگ متن', '#1f3c88'),
    color('accent', 'رنگ تأکید', '#ff6b35'),
  ],
  swatch: ['#fffdf5', '#1f3c88', '#ff6b35', '#ffc61a'],
  brandColors: { ink: 0, accent: 1 },
  build(b) {
    const paper = b.color('paper');
    const ink = b.color('ink');
    const accent = b.color('accent');
    const { W, H } = b.f;
    const title = b.text('title');
    const L = b.by({
      portrait: { text: [90, 160, 900, 640], titleMax: 170, sub: 50, badge: [860, 860, 250], cta: 1690 },
      square: { text: [140, 80, 800, 460], titleMax: 120, sub: 40, badge: [930, 560, 190], cta: 0 },
      landscape: { text: [880, 150, 960, 520], titleMax: 140, sub: 46, badge: [1720, 620, 200], cta: 800 },
    });
    const [tx, ty, tw, th] = L.text as [number, number, number, number];
    const [bx, by, bs] = L.badge as [number, number, number];
    const titleSize = fitFontSize(title, { boxWidth: tw, max: L.titleMax, min: 64, maxLines: 2 });

    b.add(backdrop(b, 'bg', paper));
    b.add(backdrop(b, 'lines', `${paperPattern('#9cc9f5', 64)}`, `background-size:100% ${b.u(64)};opacity:.9`));
    b.style(`.${b.c('margin')}{position:absolute;top:0;height:100%;right:${b.u(b.by({ portrait: 110, square: 90, landscape: 140 }))};width:${b.u(4)};background:${alpha('#ef476f', 0.6)}}`);
    b.add(`<div class="${b.c('margin')}"></div>`);
    // Punch holes on the left edge.
    for (let i = 0; i < 6; i++) {
      const y = (H / 6) * (i + 0.5);
      box(b, `hole${i}`, 26, y - 22, 44, 44, `border-radius:50%;background:${darken(paper, 0.12)};box-shadow:inset 0 ${b.u(4)} ${b.u(6)} rgba(0,0,0,.15)`);
      b.add(`<div class="${b.c(`hole${i}`)}"></div>`);
    }

    centerStack(b, 'stack', tx, ty, tw, th, { gap: 20 });
    b.style(
      `.${b.c('title')}{position:relative;font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.25;color:${ink}}` +
        `.${b.c('under')}{width:${b.u(Math.min(tw, 700))};height:${b.u(40)};margin-top:-${b.u(10)}}` +
        `.${b.c('sub')}{font-size:${b.u(L.sub)};font-weight:600;color:${alpha(ink, 0.85)};background:${alpha('#ffe066', 0.7)};padding:${b.u(4)} ${b.u(18)};border-radius:${b.u(8)}}`,
    );
    const sub = b.text('subtitle');
    const underline = svg(
      '0 0 700 40',
      `<path class="${b.c('scribble')}" d="M10 26 C120 8 220 34 340 18 C460 4 560 30 690 14" stroke="${accent}" stroke-width="10" fill="none" stroke-linecap="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>`,
      ' preserveAspectRatio="none"',
    );
    b.add(
      `<div class="${b.c('stack')}"><div class="${b.c('title')}">${words(b, title, 'title', { at: 0.3, reveal: 'drop', stagger: 0.15, duration: 0.8 })}</div>` +
        `<div class="${b.c('under')}">${underline}</div>` +
        (sub ? `<div class="${b.c('sub')}">${b.t('subtitle')}</div>` : '') +
        `</div>`,
    );

    // Stationery.
    type Item = [name: string, x: number, y: number, w: number, h: number, rot: number, art: string];
    const items: Item[] = b.by<Item[]>({
      portrait: [
        ['pack', 560, 900, 420, 560, 6, backpack('#4f7cff')],
        ['note', 150, 960, 330, 420, -10, notebook(accent)],
        ['apple', 420, 1310, 200, 200, 0, svg('-70 -120 140 125', apple(b.c('ap')))],
        ['pencil', 80, 1500, 640, 128, -12, pencil('#ffc61a')],
        ['ruler', 380, 1620, 600, 100, 8, ruler()],
      ],
      square: [
        ['pack', 640, 520, 300, 400, 6, backpack('#4f7cff')],
        ['note', 200, 540, 260, 330, -10, notebook(accent)],
        ['apple', 470, 700, 170, 170, 0, svg('-70 -120 140 125', apple(b.c('ap')))],
        ['pencil', 140, 880, 520, 104, -6, pencil('#ffc61a')],
        ['ruler', 560, 930, 380, 64, 5, ruler()],
      ],
      landscape: [
        ['pack', 420, 300, 360, 480, 6, backpack('#4f7cff')],
        ['note', 140, 330, 290, 370, -10, notebook(accent)],
        ['apple', 680, 640, 170, 170, 0, svg('-70 -120 140 125', apple(b.c('ap')))],
        ['pencil', 120, 800, 560, 112, -6, pencil('#ffc61a')],
        ['ruler', 640, 930, 400, 66, 4, ruler()],
      ],
    });
    items.forEach(([name, x, y, w, h, rot, art], i) => {
      box(b, name, x, y, w, h, 'z-index:3');
      b.add(`<div class="${b.c(name)}">${art}</div>`);
      b.fromTo(name, { opacity: 0, scale: 0.2, rotation: rot - 30 }, { opacity: 1, scale: 1, rotation: rot, duration: 0.7, ease: 'back.out(2)' }, 1.0 + i * 0.15);
    });
    const badgeText = b.text('badge');
    if (badgeText) b.add(badge(b, 'badge', { x: bx, y: by, size: bs, bg: accent, fg: '#fff', big: badgeText, small: b.text('badgeSmall'), at: 2.0 }));
    const ctaText = b.text('cta');
    if (ctaText && L.cta) {
      b.style(`.${b.c('ctaw')}{position:absolute;left:${b.u(b.f.landscape ? tx : 0)};top:${b.u(L.cta)};width:${b.f.landscape ? b.u(tw) : '100%'};display:flex;justify-content:center;z-index:6}`);
      b.add(`<div class="${b.c('ctaw')}">${cta(b, 'cta', ctaText, { bg: ink, fg: '#fff', size: b.by({ portrait: 46, square: 36, landscape: 40 }), at: 2.4, arrow: true })}</div>`);
    }
    b.add(
      particles(b, 'doodles', {
        count: b.by({ portrait: 12, square: 8, landscape: 10 }),
        shapes: ['star', 'ring', 'sparkle'],
        colors: [accent, '#ffc61a', '#4f7cff', '#2ec4b6'],
        size: [26, 48],
        area: { x: [8, 92], y: [4, 96] },
        drift: { x: [-10, 10], y: [-14, 14] },
        spin: [30, 120],
        opacity: [0.75, 1],
        at: 0.6,
        z: 2,
      }),
    );
    void W;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo('lines', { opacity: 0, y: b.px(40) }, { opacity: 0.9, y: 0, duration: 0.6 }, 0);
    b.fromTo('scribble', { attr: { 'stroke-dashoffset': 100 } }, { attr: { 'stroke-dashoffset': 0 }, duration: 0.8, ease: 'power2.inOut' }, 0.9);
    if (sub) b.fromTo('sub', { opacity: 0, scaleX: 0, transformOrigin: '100% 50%' }, { opacity: 1, scaleX: 1, duration: 0.5, ease: 'power3.out' }, 1.3);
  },
});
