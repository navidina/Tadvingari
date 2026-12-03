import { svg } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, centerStack, words } from '../kit/fx';
import { color, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Mehr greeting on a chalkboard: chalk doodles draw themselves around the message. */
export const schoolMehrGreeting = defineScene({
  meta: {
    id: 'scene.school-mehr-greeting',
    category: 'occasion',
    occasion: 'school_reopening',
    nameFa: 'تبریک آغاز مهر روی تخته‌سیاه',
    descriptionFa: 'تبریک شروع سال تحصیلی برای مدارس و آموزشگاه‌ها با تخته‌سیاه و نقاشی‌های گچی که کشیده می‌شوند.',
    tags: ['بازگشایی مدارس', 'مهر', 'مدرسه', 'آموزشگاه', 'تبریک', 'سال تحصیلی', 'تخته سیاه', 'معلم'],
    premium: false,
    defaultDuration: 7,
  },
  params: [
    text('kicker', 'متن کوچک', 'سلام مهر', 24),
    text('title', 'عنوان', 'سال تحصیلی نو مبارک', 34),
    text('subtitle', 'توضیح', 'با آرزوی سالی پر از یادگیری و شادی', 70),
    text('school', 'نام مدرسه/آموزشگاه', 'آموزشگاه شما', 40),
    color('board', 'رنگ تخته', '#22493b'),
    color('frame', 'رنگ قاب', '#b07a44'),
    color('chalk', 'رنگ گچ تأکیدی', '#ffd166'),
  ],
  swatch: ['#22493b', '#b07a44', '#ffd166', '#ffffff'],
  brandColors: { chalk: 1 },
  build(b) {
    const board = b.color('board');
    const frame = b.color('frame');
    const chalk = b.color('chalk');
    const { W, H } = b.f;
    const f = b.by({ portrait: 44, square: 36, landscape: 40 });
    const title = b.text('title');
    const tw = W - f * 2 - 200;
    const titleSize = fitFontSize(title, { boxWidth: tw, max: b.by({ portrait: 150, square: 110, landscape: 130 }), min: 60, maxLines: 2 });

    b.add(backdrop(b, 'wood', `linear-gradient(135deg,${lighten(frame, 0.15)},${darken(frame, 0.25)})`));
    b.style(
      `.${b.c('board')}{position:absolute;left:${b.u(f)};top:${b.u(f)};width:${b.u(W - f * 2)};height:${b.u(H - f * 2)};border-radius:${b.u(12)};` +
        `background:radial-gradient(90% 70% at 50% 45%,${lighten(board, 0.12)} 0%,${board} 60%,${darken(board, 0.3)} 100%);box-shadow:inset 0 0 ${b.u(60)} rgba(0,0,0,.45)}` +
        `.${b.c('smudge')}{position:absolute;left:${b.u(W * 0.1)};top:${b.u(H * 0.15)};width:${b.u(W * 0.5)};height:${b.u(H * 0.2)};border-radius:50%;background:${alpha('#ffffff', 0.05)};filter:blur(${b.u(30)})}` +
        `.${b.c('tray')}{position:absolute;left:${b.u(f + 40)};bottom:${b.u(f - 18)};width:${b.u(W - f * 2 - 80)};height:${b.u(22)};background:${darken(frame, 0.2)};border-radius:${b.u(6)}}` +
        `.${b.c('stick')}{position:absolute;bottom:${b.u(f)};width:${b.u(70)};height:${b.u(16)};border-radius:${b.u(6)}}`,
    );
    b.add(`<div class="${b.c('board')}"></div><div class="${b.c('smudge')}"></div><div class="${b.c('tray')}"></div>`);
    [
      ['s1', W * 0.62, '#ffffff'],
      ['s2', W * 0.7, chalk],
      ['s3', W * 0.76, '#ff9fb2'],
    ].forEach(([n, x, c]) => {
      b.style(`.${b.c(String(n))}{left:${b.u(Number(x))};background:${c}}`);
      b.add(`<div class="${b.c('stick')} ${b.c(String(n))}"></div>`);
    });

    // Chalk doodles (stroke-drawn).
    const chalkStroke = (d: string, c: string, cls: string) =>
      `<path class="${b.c(cls)} ${b.c('draw')}" d="${d}" stroke="${c}" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" opacity=".9"/>`;
    const doodles: [string, number, number, number, string][] = b.by({
      portrait: [
        ['sun', 110, 150, 220, ''],
        ['abc', 640, 1450, 330, ''],
        ['star', 760, 160, 180, ''],
        ['plane', 110, 1430, 300, ''],
      ],
      square: [
        ['sun', 90, 80, 150, ''],
        ['abc', 760, 820, 220, ''],
        ['star', 850, 90, 130, ''],
        ['plane', 90, 800, 220, ''],
      ],
      landscape: [
        ['sun', 110, 90, 180, ''],
        ['abc', 1520, 760, 270, ''],
        ['star', 1650, 90, 150, ''],
        ['plane', 120, 760, 260, ''],
      ],
    });
    const art: Record<string, string> = {
      sun: svg(
        '0 0 100 100',
        chalkStroke('M50 30 A20 20 0 1 1 49.9 30 Z', chalk, 'd1') +
          chalkStroke('M50 4 V16 M50 84 V96 M4 50 H16 M84 50 H96 M18 18 L27 27 M73 73 L82 82 M82 18 L73 27 M18 82 L27 73', chalk, 'd2'),
      ),
      star: svg('0 0 100 100', chalkStroke('M50 6 L62 38 L96 40 L69 61 L79 94 L50 75 L21 94 L31 61 L4 40 L38 38 Z', '#ff9fb2', 'd3')),
      plane: svg('0 0 120 100', chalkStroke('M6 50 L114 10 L80 90 L58 60 Z M58 60 L114 10', '#ffffff', 'd4') + chalkStroke('M6 80 C30 70 40 90 60 84', '#ffffff', 'd5')),
      abc: svg(
        '0 0 120 80',
        `<text x="60" y="56" text-anchor="middle" font-family="${b.fonts.heading.replace(/"/g, "'")}" font-weight="800" font-size="44" fill="none" stroke="#ffffff" stroke-width="1.6" class="${b.c('abc-t')}">الف ب پ</text>`,
      ),
    };
    for (const [name, x, y, s] of doodles) {
      box(b, name, x, y, s, name === 'abc' ? s * 0.66 : s, 'z-index:3');
      b.add(`<div class="${b.c(name)}">${art[name]}</div>`);
    }

    centerStack(b, 'stack', (W - tw) / 2, 0, tw, H, { gap: 18 });
    const chalkText = `text-shadow:0 0 ${b.u(2)} rgba(255,255,255,.6),${b.u(2)} ${b.u(2)} ${b.u(4)} rgba(0,0,0,.25)`;
    b.style(
      `.${b.c('kicker')}{font-size:${b.u(b.by({ portrait: 60, square: 46, landscape: 52 }))};font-weight:800;color:${chalk};${chalkText}}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.3;color:#f7f7f2;${chalkText}}` +
        `.${b.c('sub')}{font-size:${b.u(b.by({ portrait: 48, square: 38, landscape: 42 }))};font-weight:500;color:${alpha('#ffffff', 0.85)};text-wrap:balance}` +
        `.${b.c('school')}{margin-top:${b.u(20)};font-size:${b.u(b.by({ portrait: 44, square: 34, landscape: 38 }))};font-weight:700;color:${chalk};border-top:${b.u(3)} dashed ${alpha(chalk, 0.6)};padding-top:${b.u(14)}}`,
    );
    const kicker = b.text('kicker');
    const sub = b.text('subtitle');
    const school = b.text('school');
    b.add(
      `<div class="${b.c('stack')}">${kicker ? `<div class="${b.c('kicker')}">${words(b, kicker, 'kicker', { at: 0.3, reveal: 'blur', stagger: 0.1 })}</div>` : ''}` +
        `<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.8, reveal: 'blur', stagger: 0.14, duration: 0.6 })}</div>` +
        (sub ? `<div class="${b.c('sub')}">${words(b, sub, 'sub', { at: 1.8, reveal: 'blur', stagger: 0.06, duration: 0.5 })}</div>` : '') +
        (school ? `<div class="${b.c('school')}">${b.t('school')}</div>` : '') +
        `</div>`,
    );

    b.fromTo('board', { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0);
    b.fromTo('draw', { attr: { 'stroke-dashoffset': 100 } }, { attr: { 'stroke-dashoffset': 0 }, duration: 1, ease: 'power1.inOut', stagger: 0.3 }, 1.2);
    b.fromTo('abc', { opacity: 0, x: b.px(30) }, { opacity: 1, x: 0, duration: 0.8 }, 2.4);
    b.loop('sun', { rotation: 12 }, 2.5, 1.6);
    if (school) b.fromTo('school', { opacity: 0, y: b.px(20) }, { opacity: 1, y: 0, duration: 0.6 }, 2.6);
  },
});
