import { archFrame, blossomBranch, girihPattern, haftsinTable } from '../kit/art';
import { alpha, darken, lighten, mix } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { box, glow, particles, words } from '../kit/fx';
import { color, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Nowruz greeting card: full haft-sin table, blossom branch, falling petals. */
export const nowruzHaftsinGreeting = defineScene({
  meta: {
    id: 'scene.nowruz-haftsin-greeting',
    category: 'occasion',
    occasion: 'nowruz',
    nameFa: 'کارت تبریک نوروز با سفرهٔ هفت‌سین',
    descriptionFa: 'کارت تبریک متحرک نوروز با سفرهٔ هفت‌سین، شکوفه‌های بهاری و نام فرستنده.',
    tags: ['نوروز', 'عید', 'هفت‌سین', 'تبریک', 'سال نو', 'بهار', 'شکوفه', 'کارت تبریک'],
    premium: false,
    defaultDuration: 7,
  },
  params: [
    text('title', 'عنوان', 'نوروز مبارک', 28),
    text('subtitle', 'متن تبریک', 'سال نو، روزهای نو، شادی‌های نو', 70),
    text('year', 'سال', '۱۴۰۶', 8),
    text('sender', 'فرستنده', 'از طرف خانوادهٔ شما', 40),
    color('bg', 'رنگ پس‌زمینه', '#0e4a43'),
    color('accent', 'رنگ طلایی', '#f2c45a'),
    color('petal', 'رنگ شکوفه', '#f9b6c8'),
  ],
  swatch: ['#0e4a43', '#f2c45a', '#f9b6c8', '#d7263d'],
  brandColors: { bg: 0, accent: 1 },
  build(b) {
    const bg = b.color('bg');
    const gold = b.color('accent');
    const petal = b.color('petal');
    const { W, H } = b.f;
    const title = b.text('title');
    const subtitle = b.text('subtitle');
    const year = b.text('year');
    const sender = b.text('sender');

    // Layout (design units).
    const L = b.by({
      portrait: { textX: 150, textW: 780, pillY: 400, titleMax: 200, subMax: 56, tableX: -90, tableY: 1130, tableW: 1260, senderY: 1840, branch: [560, 10, 560], arch: [110, 250, 860, 1150] },
      square: { textX: 110, textW: 860, pillY: 60, titleMax: 150, subMax: 44, tableX: 80, tableY: 520, tableW: 920, senderY: 1050, branch: [700, -30, 400], arch: [0, 0, 0, 0] },
      landscape: { textX: 1020, textW: 820, pillY: 250, titleMax: 170, subMax: 50, tableX: 0, tableY: 330, tableW: 1060, senderY: 880, branch: [1440, -30, 480], arch: [0, 0, 0, 0] },
    });
    const titleSize = fitFontSize(title, { boxWidth: L.textW, max: L.titleMax, min: 70, maxLines: 2 });
    const subSize = fitFontSize(subtitle, { boxWidth: L.textW, max: L.subMax, min: 30, maxLines: 2, charEm: 0.4 });
    const tableH = (L.tableW * 420) / 1000;
    const [bx, by, bw] = L.branch as [number, number, number];

    b.style(
      `.${b.c('bg')}{position:absolute;inset:0;background:radial-gradient(120% 80% at 50% 30%,${lighten(bg, 0.12)} 0%,${bg} 55%,${darken(bg, 0.45)} 100%)}` +
        `.${b.c('pattern')}{position:absolute;left:-10%;top:-10%;width:120%;height:120%;background-image:${girihPattern(gold, 0.16, 140)};background-size:${b.u(140)} ${b.u(140)}}` +
        `.${b.c('stack')}{position:absolute;left:${b.u(L.textX)};top:${b.u(L.pillY)};width:${b.u(L.textW)};display:flex;flex-direction:column;align-items:center;gap:${b.u(26)};text-align:center;z-index:3}` +
        `.${b.c('pill')}{display:inline-block;padding:${b.u(8)} ${b.u(34)};border-radius:999px;border:${b.u(3)} solid ${alpha(gold, 0.8)};color:${gold};font-weight:700;font-size:${b.u(40)};font-family:${b.fonts.heading};background:${alpha(darken(bg, 0.3), 0.4)}}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.3;filter:drop-shadow(0 ${b.u(6)} ${b.u(16)} ${alpha('#000000', 0.35)});text-wrap:balance}` +
        `.${b.c('title-w')}{color:${gold};background:linear-gradient(180deg,${lighten(gold, 0.5)} 10%,${gold} 55%,${darken(gold, 0.2)} 100%);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;padding:0 ${b.u(4)}}` +
        `.${b.c('sub')}{font-size:${b.u(subSize)};font-weight:500;line-height:1.6;color:${alpha('#ffffff', 0.92)};text-wrap:balance}` +
        `.${b.c('sender')}{position:absolute;left:${b.u(b.f.landscape ? L.textX : 0)};width:${b.f.landscape ? b.u(L.textW) : '100%'};top:${b.u(L.senderY - 64)};text-align:center;z-index:3;font-size:${b.u(b.by({ portrait: 42, square: 34, landscape: 38 }))};font-weight:600;color:${lighten(gold, 0.5)}}` +
        `.${b.c('line')}{display:inline-block;width:${b.u(90)};height:${b.u(3)};background:${gold};vertical-align:middle;margin:0 ${b.u(18)};opacity:.8}`,
    );
    const [ax, ay, aw, ah] = L.arch as [number, number, number, number];
    if (aw) box(b, 'arch', ax, ay, aw, ah, 'z-index:1');
    box(b, 'table', L.tableX, L.tableY, L.tableW, tableH, 'z-index:2');
    box(b, 'branch', bx, by, bw, (bw * 420) / 600, 'z-index:2');
    box(b, 'branch-in', 0, 0, bw, (bw * 420) / 600);
    b.style(`.${b.c('branch-in')}{transform-origin:100% 50%}`);

    b.add(`<div class="${b.c('bg')}"></div><div class="${b.c('pattern')}"></div>`);
    b.add(glow(b, 'glow', gold, b.f.landscape ? 1415 : W / 2, b.by({ portrait: 560, square: 300, landscape: 420 }), b.by({ portrait: 1100, square: 800, landscape: 900 }), 0.22));
    if (aw) b.add(`<div class="${b.c('arch')}">${archFrame(gold, 0.55)}</div>`);
    b.add(`<div class="${b.c('branch')}"><div class="${b.c('branch-in')}">${blossomBranch(b.c('br'), petal)}</div></div>`);
    b.add(
      `<div class="${b.c('stack')}">` +
        (year ? `<div class="${b.c('pill')}">${b.t('year')}</div>` : '') +
        `<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.5, reveal: 'rise', stagger: 0.14, duration: 0.9 })}</div>` +
        (subtitle ? `<div class="${b.c('sub')}">${words(b, subtitle, 'sub', { at: 1.3, reveal: 'blur', stagger: 0.06 })}</div>` : '') +
        `</div>`,
    );
    b.add(`<div class="${b.c('table')}">${haftsinTable(b.c('hs'), b.c('item'), { cloth: mix(bg, '#7a1f2b', 0.75), clothAccent: '#d7263d', gold })}</div>`);
    if (sender) b.add(`<div class="${b.c('sender')}"><span class="${b.c('line')}"></span>${b.t('sender')}<span class="${b.c('line')}"></span></div>`);
    b.add(
      particles(b, 'petals', {
        count: b.by({ portrait: 26, square: 18, landscape: 22 }),
        shapes: ['petal', 'petal', 'petal', 'sparkle'],
        colors: [petal, lighten(petal, 0.3), '#ffffff'],
        size: [16, 34],
        area: { x: [0, 100], y: [-5, 80] },
        drift: { x: [-60, 60], y: [80, 220] },
        spin: [90, 360],
        opacity: [0.55, 0.95],
        depth: true,
        at: 0.3,
        z: 4,
      }),
    );
    void H;

    // Choreography.
    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.6 }, 0);
    b.drift('pattern', { x: 0, y: 0 }, { x: b.px(-70), y: b.px(-40) });
    if (aw) b.fromTo('arch', { opacity: 0, y: b.px(60) }, { opacity: 1, y: 0, duration: 1.2, ease: 'power2.out' }, 0.2);
    b.fromTo('glow', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 1.6, ease: 'power2.out' }, 0.2);
    b.fromTo('branch', { opacity: 0, x: b.px(160) }, { opacity: 1, x: 0, duration: 1.2, ease: 'power3.out' }, 0.1);
    b.loop('branch-in', { rotation: -2.5 }, 1.3, 2.4);
    if (year) b.fromTo('pill', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.6, ease: 'back.out(2)' }, 0.3);
    b.fromTo('item', { opacity: 0, scale: 0, transformOrigin: '50% 100%' }, { opacity: 1, scale: 1, duration: 0.6, ease: 'back.out(1.8)', stagger: 0.09 }, 1.4);
    if (sender) b.fromTo('sender', { opacity: 0, y: b.px(30) }, { opacity: 1, y: 0, duration: 0.7, ease: 'power2.out' }, 2.6);
    b.loop('title', { y: -b.px(8) }, 2.2, 1.8);
  },
});
