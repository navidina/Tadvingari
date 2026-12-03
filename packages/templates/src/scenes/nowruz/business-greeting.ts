import { blossomBranch, cornerOrnament, girihPattern, sabzeh, goldfishBowl, svg } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, centerStack, logoOr, particles, words } from '../kit/fx';
import { color, logoParam, text, textarea } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Formal business Nowruz greeting with logo, gold frame and islimi corners. */
export const nowruzBusinessGreeting = defineScene({
  meta: {
    id: 'scene.nowruz-business-greeting',
    category: 'occasion',
    occasion: 'nowruz',
    nameFa: 'تبریک نوروز سازمانی با لوگو',
    descriptionFa: 'تبریک رسمی سال نو برای کسب‌وکارها با لوگو، قاب طلایی اسلیمی و پیام مدیریت.',
    tags: ['نوروز', 'عید', 'تبریک', 'سازمانی', 'شرکتی', 'لوگو', 'کسب‌وکار', 'سال نو'],
    premium: true,
    defaultDuration: 8,
  },
  params: [
    logoParam(),
    text('company', 'نام کسب‌وکار', 'نام مجموعهٔ شما', 40),
    text('title', 'عنوان', 'نوروزتان پیروز', 28),
    text('year', 'سال', '۱۴۰۶', 8),
    textarea('message', 'پیام', 'فرارسیدن نوروز و آغاز سال نو را به شما و خانوادهٔ گرامی‌تان تبریک می‌گوییم.', 160),
    text('signature', 'امضا', 'مدیریت و کارکنان', 40),
    color('bg', 'رنگ پس‌زمینه', '#fbf6ec'),
    color('ink', 'رنگ متن', '#123b4a'),
    color('gold', 'رنگ طلایی', '#c9973a'),
  ],
  swatch: ['#fbf6ec', '#123b4a', '#c9973a', '#f9b6c8'],
  brandColors: { ink: 0, gold: 1 },
  build(b) {
    const bg = b.color('bg');
    const ink = b.color('ink');
    const gold = b.color('gold');
    const { W, H } = b.f;
    const margin = b.by({ portrait: 56, square: 40, landscape: 44 });
    const title = b.text('title');
    const message = b.text('message');
    const L = b.by({
      portrait: { stack: [120, 200, 840, 1300], logo: 260, titleMax: 170, msg: 54, art: [300, 1500, 480, 260] },
      square: { stack: [140, 90, 800, 760], logo: 150, titleMax: 110, msg: 36, art: [380, 850, 320, 170] },
      landscape: { stack: [460, 90, 1000, 760], logo: 160, titleMax: 120, msg: 40, art: [1510, 760, 340, 180] },
    });
    const [sx, sy, sw, sh] = L.stack as [number, number, number, number];
    const [ax, ay, aw, ah] = L.art as [number, number, number, number];
    const titleSize = fitFontSize(title, { boxWidth: sw, max: L.titleMax, min: 60, maxLines: 1 });
    const msgSize = fitFontSize(message, { boxWidth: sw, max: L.msg, min: 26, maxLines: 3, charEm: 0.4 });

    b.add(backdrop(b, 'bg', `radial-gradient(80% 60% at 50% 40%,${lighten(bg, 0.6)} 0%,${bg} 60%,${darken(bg, 0.06)} 100%)`));
    b.add(backdrop(b, 'pattern', `${girihPattern(gold, 0.12, 160)}`, `background-size:${b.u(160)} ${b.u(160)}`));
    // Double gold frame.
    b.style(
      `.${b.c('frame')}{position:absolute;left:${b.u(margin)};top:${b.u(margin)};width:${b.u(W - margin * 2)};height:${b.u(H - margin * 2)};border:${b.u(5)} solid ${gold};border-radius:${b.u(26)}}` +
        `.${b.c('frame2')}{position:absolute;left:${b.u(margin + 16)};top:${b.u(margin + 16)};width:${b.u(W - margin * 2 - 32)};height:${b.u(H - margin * 2 - 32)};border:${b.u(2)} solid ${alpha(gold, 0.7)};border-radius:${b.u(18)}}`,
    );
    b.add(`<div class="${b.c('frame')}"></div><div class="${b.c('frame2')}"></div>`);
    const cs = b.by({ portrait: 230, square: 170, landscape: 190 });
    const corners: [string, number, number, string][] = [
      ['tl', margin - 6, margin - 6, ''],
      ['tr', W - margin - cs + 6, margin - 6, 'scaleX(-1)'],
      ['bl', margin - 6, H - margin - cs + 6, 'scaleY(-1)'],
      ['br', W - margin - cs + 6, H - margin - cs + 6, 'scale(-1,-1)'],
    ];
    for (const [k, x, y, tf] of corners) {
      box(b, `c-${k}`, x, y, cs, cs, 'z-index:2');
      b.style(`.${b.c(`c-${k}`)} .${b.c('ci')}{width:100%;height:100%;transform:${tf || 'none'}}`);
      b.add(`<div class="${b.c(`c-${k}`)} ${b.c('corner')}"><div class="${b.c('ci')}">${cornerOrnament(gold)}</div></div>`);
    }
    // Blossom branches entering from the sides.
    const brw = b.by({ portrait: 430, square: 330, landscape: 400 });
    box(b, 'br1', W - brw - margin + 30, b.by({ portrait: 150, square: 120, landscape: 140 }), brw, (brw * 420) / 600, 'z-index:3');
    b.add(`<div class="${b.c('br1')}">${blossomBranch(b.c('bb'), '#f7b2c4')}</div>`);

    centerStack(b, 'stack', sx, sy, sw, sh, { gap: b.by({ portrait: 34, square: 20, landscape: 22 }) });
    b.style(
      `.${b.c('logo')}{width:${b.u(L.logo)};height:${b.u(L.logo)};border-radius:50%;background-color:#fff;border:${b.u(4)} solid ${gold};box-shadow:0 ${b.u(10)} ${b.u(30)} ${alpha(ink, 0.15)};background-origin:content-box;padding:${b.u(L.logo * 0.14)}}` +
        `.${b.c('logo')}.${b.c('logo-text')}{display:flex;align-items:center;justify-content:center;font-size:${b.u(L.logo * 0.16)};color:${ink};font-weight:800;padding:${b.u(16)};line-height:1.3}` +
        `.${b.c('company')}{font-size:${b.u(b.by({ portrait: 44, square: 32, landscape: 36 }))};font-weight:700;color:${gold};letter-spacing:0}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};color:${ink};line-height:1.25}` +
        `.${b.c('year')}{display:inline-flex;align-items:center;gap:${b.u(18)};font-size:${b.u(b.by({ portrait: 54, square: 40, landscape: 44 }))};font-weight:800;color:${gold}}` +
        `.${b.c('year')} i{display:inline-block;width:${b.u(70)};height:${b.u(3)};background:${gold}}` +
        `.${b.c('msg')}{font-size:${b.u(msgSize)};line-height:1.8;color:${alpha(ink, 0.85)};font-weight:500;text-wrap:balance;max-width:100%}` +
        `.${b.c('sig')}{font-size:${b.u(b.by({ portrait: 40, square: 30, landscape: 34 }))};font-weight:700;color:${ink}}`,
    );
    const logoUrl = b.logo();
    const company = b.text('company');
    const logo = logoUrl ? logoOr(b, 'logo', logoUrl, '', ink, '#fff') : `<div class="${b.c('logo')} ${b.c('logo-text')}">${b.t('company')}</div>`;
    const year = b.text('year');
    const sig = b.text('signature');
    b.add(
      `<div class="${b.c('stack')}"><div class="${b.c('logo-w')}">${logo}</div>${logoUrl && company ? `<div class="${b.c('company')}">${b.t('company')}</div>` : ''}` +
        `<div class="${b.c('title')}">${words(b, title, 'title', { at: 1.0, reveal: 'rise', stagger: 0.12 })}</div>` +
        (year ? `<div class="${b.c('year')}"><i></i>${b.t('year')}<i></i></div>` : '') +
        (message ? `<div class="${b.c('msg')}">${words(b, message, 'msg', { at: 1.8, reveal: 'blur', stagger: 0.035, duration: 0.5 })}</div>` : '') +
        (sig ? `<div class="${b.c('sig')}">${b.t('signature')}</div>` : '') +
        `</div>`,
    );
    // Small sabzeh + goldfish vignette.
    box(b, 'vig', ax, ay, aw, ah, 'z-index:4');
    b.add(
      `<div class="${b.c('vig')}">${svg('-200 -190 400 200', `<g transform="translate(-80 0)">${sabzeh()}</g><g transform="translate(95 0)">${goldfishBowl(b.c('gf'))}</g>`)}</div>`,
    );
    b.add(
      particles(b, 'sparks', {
        count: b.by({ portrait: 14, square: 10, landscape: 12 }),
        shapes: ['sparkle'],
        colors: [gold, lighten(gold, 0.4)],
        size: [14, 30],
        area: { x: [8, 92], y: [8, 92] },
        drift: { x: [-10, 10], y: [-20, 20] },
        twinkle: [0.6, 1.4],
        opacity: [0.6, 1],
        at: 0.8,
        z: 6,
      }),
    );
    void H;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.5 }, 0);
    b.fromTo(['frame', 'frame2'], { opacity: 0, scale: 1.06 }, { opacity: 1, scale: 1, duration: 1, ease: 'power2.out', stagger: 0.15 }, 0.1);
    b.fromTo('corner', { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.8, ease: 'back.out(1.6)', stagger: 0.1 }, 0.3);
    b.fromTo('br1', { opacity: 0, x: b.px(80) }, { opacity: 1, x: 0, duration: 1.2, ease: 'power2.out' }, 0.5);
    b.fromTo('logo-w', { opacity: 0, scale: 0.5, rotation: -20 }, { opacity: 1, scale: 1, rotation: 0, duration: 0.9, ease: 'back.out(1.8)' }, 0.4);
    if (logoUrl && company) b.fromTo('company', { opacity: 0, y: b.px(20) }, { opacity: 1, y: 0, duration: 0.6 }, 0.8);
    if (year) b.fromTo('year', { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.6, ease: 'back.out(2)' }, 1.5);
    if (sig) b.fromTo('sig', { opacity: 0, y: b.px(20) }, { opacity: 1, y: 0, duration: 0.6 }, 3.0);
    b.fromTo('vig', { opacity: 0, y: b.px(40) }, { opacity: 1, y: 0, duration: 0.8, ease: 'power2.out' }, 2.4);
  },
});
