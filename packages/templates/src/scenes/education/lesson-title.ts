import { gradCap, openBook } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, centerStack, particles, words } from '../kit/fx';
import { color, select, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Lesson title card for courses: lesson chip, big title, instructor and a progress bar. */
export const eduLessonTitle = defineScene({
  meta: {
    id: 'scene.edu-lesson-title',
    category: 'education',
    nameFa: 'عنوان درس',
    descriptionFa: 'کارت عنوان جلسه برای دوره‌های آموزشی با شمارهٔ درس، عنوان، نام مدرس و نوار پیشرفت.',
    tags: ['آموزشی', 'درس', 'دوره', 'عنوان', 'مدرس', 'کلاس', 'آموزش آنلاین', 'جلسه'],
    premium: false,
    defaultDuration: 5,
  },
  params: [
    text('chip', 'شمارهٔ درس', 'درس ۳', 16),
    text('title', 'عنوان درس', 'اصول طراحی رابط کاربری', 50),
    text('teacher', 'مدرس', 'مدرس: سارا محمدی', 40),
    text('meta', 'اطلاعات تکمیلی', '۱۲ دقیقه • سطح مقدماتی', 40),
    select('icon', 'آیکون', 'cap', [
      ['cap', 'کلاه فارغ‌التحصیلی'],
      ['book', 'کتاب'],
      ['none', 'بدون آیکون'],
    ]),
    color('bg', 'رنگ پس‌زمینه', '#14213d'),
    color('accent', 'رنگ تأکید', '#4cc9f0'),
    color('accent2', 'رنگ دوم', '#ffd166'),
  ],
  swatch: ['#14213d', '#4cc9f0', '#ffd166', '#ffffff'],
  brandColors: { bg: 0, accent: 1 },
  build(b) {
    const bg = b.color('bg');
    const accent = b.color('accent');
    const a2 = b.color('accent2');
    const fg = b.on(bg, '#14213d', '#ffffff');
    const { W, H } = b.f;
    const title = b.text('title');
    const tw = b.by({ portrait: 900, square: 900, landscape: 1150 });
    const titleSize = fitFontSize(title, { boxWidth: tw, max: b.by({ portrait: 130, square: 100, landscape: 110 }), min: 54, maxLines: 3 });

    b.add(backdrop(b, 'bg', `radial-gradient(90% 70% at 80% 10%,${lighten(bg, 0.18)} 0%,${bg} 55%,${darken(bg, 0.4)} 100%)`));
    b.add(
      backdrop(
        b,
        'grid',
        `linear-gradient(${alpha(fg, 0.06)} ${b.u(2)},transparent ${b.u(2)}) 0 0/${b.u(80)} ${b.u(80)},linear-gradient(90deg,${alpha(fg, 0.06)} ${b.u(2)},transparent ${b.u(2)}) 0 0/${b.u(80)} ${b.u(80)}`,
      ),
    );
    // Geometric shapes.
    const shapes: [string, number, number, number, string][] = b.by({
      portrait: [
        ['circ', 760, 220, 260, `border-radius:50%;border:${b.u(14)} solid ${accent}`],
        ['sq', 90, 1500, 180, `border-radius:${b.u(30)};background:${a2}`],
        ['ring', 820, 1580, 120, `border-radius:50%;background:${alpha(accent, 0.3)}`],
      ],
      square: [
        ['circ', 820, 60, 200, `border-radius:50%;border:${b.u(12)} solid ${accent}`],
        ['sq', 70, 860, 140, `border-radius:${b.u(24)};background:${a2}`],
        ['ring', 900, 880, 100, `border-radius:50%;background:${alpha(accent, 0.3)}`],
      ],
      landscape: [
        ['circ', 1580, 80, 240, `border-radius:50%;border:${b.u(14)} solid ${accent}`],
        ['sq', 120, 820, 160, `border-radius:${b.u(28)};background:${a2}`],
        ['ring', 300, 120, 110, `border-radius:50%;background:${alpha(accent, 0.3)}`],
      ],
    });
    for (const [n, x, y, s, css] of shapes) {
      box(b, n, x, y, s, s, `${css};z-index:1`);
      b.add(`<div class="${b.c(n)}"></div>`);
    }
    const icon = b.select('icon');
    const is = b.by({ portrait: 300, square: 200, landscape: 300 });
    if (icon !== 'none') {
      const ip = b.by({ portrait: [W / 2 - is / 2, 300], square: [W / 2 - is / 2, 110], landscape: [220, H / 2 - is / 2] });
      box(b, 'icon', ip[0]!, ip[1]!, is, is * 0.65, 'z-index:3');
      b.add(`<div class="${b.c('icon')}">${icon === 'book' ? openBook(accent) : gradCap(lighten(bg, 0.35), a2)}</div>`);
    }

    const sx = b.f.landscape ? W - tw - 120 : (W - tw) / 2;
    const sy = b.by({ portrait: 600, square: 300, landscape: 0 });
    centerStack(b, 'stack', sx, sy, tw, b.by({ portrait: 900, square: 640, landscape: H }), { gap: 22, align: b.f.landscape ? 'start' : 'center' });
    b.style(
      `.${b.c('chip')}{display:inline-block;font-size:${b.u(b.by({ portrait: 48, square: 36, landscape: 40 }))};font-weight:800;color:${bg};background:${accent};padding:${b.u(8)} ${b.u(30)};border-radius:${b.u(14)}}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.3;color:${fg};text-wrap:balance}` +
        `.${b.c('teacher')}{font-size:${b.u(b.by({ portrait: 46, square: 34, landscape: 40 }))};font-weight:700;color:${a2}}` +
        `.${b.c('meta')}{font-size:${b.u(b.by({ portrait: 38, square: 28, landscape: 32 }))};font-weight:500;color:${alpha(fg, 0.7)}}` +
        `.${b.c('bar')}{width:${b.u(Math.min(tw, 700))};height:${b.u(14)};border-radius:99px;background:${alpha(fg, 0.15)};overflow:hidden;margin-top:${b.u(10)}}` +
        `.${b.c('fill')}{width:100%;height:100%;background:linear-gradient(90deg,${a2},${accent});transform-origin:100% 50%}`,
    );
    const chip = b.text('chip');
    const teacher = b.text('teacher');
    const meta = b.text('meta');
    b.add(
      `<div class="${b.c('stack')}">${chip ? `<div class="${b.c('chip')}">${b.t('chip')}</div>` : ''}<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.5, reveal: 'rise', stagger: 0.08 })}</div>` +
        (teacher ? `<div class="${b.c('teacher')}">${b.t('teacher')}</div>` : '') +
        (meta ? `<div class="${b.c('meta')}">${b.t('meta')}</div>` : '') +
        `<div class="${b.c('bar')}"><div class="${b.c('fill')}"></div></div></div>`,
    );
    b.add(
      particles(b, 'dots', {
        count: b.by({ portrait: 14, square: 10, landscape: 14 }),
        shapes: ['dot', 'ring'],
        colors: [accent, a2, alpha(fg, 0.5)],
        size: [10, 24],
        drift: { x: [-20, 20], y: [-30, 30] },
        opacity: [0.4, 0.9],
        z: 2,
      }),
    );

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo(['circ', 'sq', 'ring'], { scale: 0, rotation: -90 }, { scale: 1, rotation: 0, duration: 0.8, ease: 'back.out(1.8)', stagger: 0.12 }, 0.1);
    b.loop('sq', { rotation: 20, y: -b.px(20) }, 1.2, 1.8);
    b.loop('circ', { scale: 1.08 }, 1.2, 1.3);
    if (icon !== 'none') {
      b.fromTo('icon', { opacity: 0, y: -b.px(80), rotation: -15 }, { opacity: 1, y: 0, rotation: 0, duration: 0.8, ease: 'bounce.out' }, 0.2);
    }
    if (chip) b.fromTo('chip', { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(2.5)' }, 0.3);
    if (teacher) b.fromTo('teacher', { opacity: 0, x: b.px(60) }, { opacity: 1, x: 0, duration: 0.5 }, 1.3);
    if (meta) b.fromTo('meta', { opacity: 0 }, { opacity: 1, duration: 0.5 }, 1.6);
    b.fromTo('fill', { scaleX: 0 }, { scaleX: 1, duration: 1.6, ease: 'power2.inOut' }, 1.6);
  },
});
