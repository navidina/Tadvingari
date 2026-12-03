import { toPersianDigits } from '@tadvingari/shared';
import { blossom, svg } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, burst, centerStack, glow, particles } from '../kit/fx';
import { color, num, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Countdown to Saal-e Tahvil: ring timer counting down, then the new-year reveal. */
export const nowruzTahvilCountdown = defineScene({
  meta: {
    id: 'scene.nowruz-tahvil-countdown',
    category: 'occasion',
    occasion: 'nowruz',
    nameFa: 'شمارش معکوس تحویل سال',
    descriptionFa: 'شمارش معکوس ثانیه‌های تحویل سال با حلقهٔ زمان‌سنج و انفجار شادی هنگام آغاز سال نو.',
    tags: ['نوروز', 'تحویل سال', 'شمارش معکوس', 'سال نو', 'عید', 'لحظهٔ تحویل', 'جشن'],
    premium: true,
    defaultDuration: 9,
  },
  params: [
    text('pre', 'متن پیش از شمارش', 'لحظهٔ تحویل سال', 30),
    num('from', 'شروع شمارش از', 5, 3, 10),
    text('title', 'عنوان پس از تحویل', 'سال نو مبارک', 24),
    text('year', 'سال', '۱۴۰۶', 8),
    text('wish', 'آرزو', 'هر روزتان نوروز، نوروزتان پیروز', 60),
    color('night', 'رنگ آسمان', '#141a46'),
    color('accent', 'رنگ طلایی', '#ffd166'),
    color('spring', 'رنگ بهار', '#2fbf71'),
  ],
  swatch: ['#141a46', '#ffd166', '#2fbf71', '#f9b6c8'],
  brandColors: { night: 0, accent: 1 },
  build(b) {
    const night = b.color('night');
    const gold = b.color('accent');
    const spring = b.color('spring');
    const { W, H } = b.f;
    const n = Math.round(b.num('from'));
    const start = b.ctx.start;
    // Real seconds (not choreography-scaled): one tick per second when the clip is long enough.
    const cs = start + Math.min(0.8, b.D * 0.1);
    const step = Math.max(0.35, Math.min(1, (b.D - (cs - start) - 2.4) / n));
    const reveal = cs + n * step;
    const cx = W / 2;
    const cy = b.by({ portrait: 900, square: 560, landscape: 560 });
    const ring = b.by({ portrait: 620, square: 470, landscape: 520 });
    const R = 90;
    const C = Math.round(2 * Math.PI * R * 100) / 100;

    b.add(backdrop(b, 'night', `radial-gradient(90% 70% at 50% 45%,${lighten(night, 0.18)} 0%,${night} 55%,${darken(night, 0.55)} 100%)`));
    b.add(backdrop(b, 'day', `radial-gradient(90% 70% at 50% 40%,${lighten(spring, 0.55)} 0%,${spring} 55%,${darken(spring, 0.35)} 100%)`, 'opacity:0'));
    b.add(
      particles(b, 'stars', {
        count: b.by({ portrait: 40, square: 28, landscape: 36 }),
        shapes: ['dot', 'dot', 'sparkle'],
        colors: ['#ffffff', lighten(gold, 0.4)],
        size: [4, 14],
        drift: { x: [-6, 6], y: [-6, 6] },
        twinkle: [0.5, 1.4],
        opacity: [0.5, 1],
        at: 0,
        z: 1,
      }),
    );
    b.add(glow(b, 'halo', gold, cx, cy, ring * 1.7, 0.3));

    // Ring timer.
    box(b, 'ring', cx - ring / 2, cy - ring / 2, ring, ring, 'z-index:3');
    b.add(
      `<div class="${b.c('ring')}">${svg(
        '-100 -100 200 200',
        `<circle r="${R}" fill="${alpha(darken(night, 0.3), 0.5)}" stroke="${alpha('#ffffff', 0.14)}" stroke-width="10"/>` +
          `<circle class="${b.c('arc')}" r="${R}" fill="none" stroke="${gold}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="0" transform="rotate(-90)"/>` +
          Array.from({ length: 12 }, (_, i) => `<rect x="-1.5" y="${-R + 14}" width="3" height="9" fill="${alpha('#ffffff', 0.5)}" transform="rotate(${i * 30})"/>`).join(''),
      )}</div>`,
    );
    // Numbers.
    b.style(
      `.${b.c('num')}{position:absolute;left:${b.u(cx - ring / 2)};top:${b.u(cy - ring / 2)};width:${b.u(ring)};height:${b.u(ring)};display:flex;align-items:center;justify-content:center;` +
        `font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(ring * 0.46)};color:#fff;text-shadow:0 0 ${b.u(40)} ${alpha(gold, 0.8)};z-index:4;opacity:0}`,
    );
    for (let i = n; i >= 1; i--) {
      b.add(`<div class="${b.c('num')} ${b.c(`n${i}`)}">${toPersianDigits(i)}</div>`);
      const t0 = cs + (n - i) * step;
      b.fromToAbs(`n${i}`, { opacity: 0, scale: 1.7 }, { opacity: 1, scale: 1, duration: Math.min(0.3, step * 0.5), ease: 'power3.out' }, t0);
      b.toAbs(`n${i}`, { opacity: 0, scale: 0.6, duration: Math.min(0.18, step * 0.3), ease: 'power2.in' }, t0 + step - Math.min(0.18, step * 0.3));
    }
    b.fromToAbs('arc', { attr: { 'stroke-dashoffset': 0 } }, { attr: { 'stroke-dashoffset': C }, duration: n * step, ease: 'none' }, cs);

    // Header text before the reveal.
    const pre = b.text('pre');
    const year = b.text('year');
    centerStack(b, 'top', 60, b.by({ portrait: 260, square: 40, landscape: 40 }), W - 120, b.by({ portrait: 260, square: 200, landscape: 200 }), { gap: 10 });
    b.style(
      `.${b.c('pre')}{font-size:${b.u(b.by({ portrait: 64, square: 50, landscape: 54 }))};font-weight:800;color:#fff;font-family:${b.fonts.heading}}` +
        `.${b.c('preyear')}{font-size:${b.u(b.by({ portrait: 48, square: 38, landscape: 40 }))};font-weight:700;color:${gold}}`,
    );
    b.add(`<div class="${b.c('top')}">${pre ? `<div class="${b.c('pre')}">${b.t('pre')}</div>` : ''}${year ? `<div class="${b.c('preyear')}">${b.t('year')}</div>` : ''}</div>`);

    // Reveal.
    const title = b.text('title');
    const wish = b.text('wish');
    const tw = b.by({ portrait: 920, square: 920, landscape: 1500 });
    const titleSize = fitFontSize(title, { boxWidth: tw, max: b.by({ portrait: 170, square: 140, landscape: 170 }), min: 70, maxLines: 2 });
    centerStack(b, 'reveal', (W - tw) / 2, 0, tw, H, { gap: 22, z: 6 });
    b.style(
      `.${b.c('ryear')}{display:inline-block;padding:${b.u(10)} ${b.u(40)};border-radius:999px;background:${alpha('#ffffff', 0.92)};color:${darken(spring, 0.45)};font-weight:900;font-size:${b.u(b.by({ portrait: 64, square: 50, landscape: 56 }))}}` +
        `.${b.c('rtitle')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};color:#fff;line-height:1.2;text-shadow:0 ${b.u(8)} ${b.u(30)} ${alpha(darken(spring, 0.6), 0.6)}}` +
        `.${b.c('rwish')}{font-size:${b.u(b.by({ portrait: 52, square: 42, landscape: 46 }))};font-weight:600;color:${lighten(spring, 0.85)};text-wrap:balance}`,
    );
    b.add(
      `<div class="${b.c('reveal')}">${year ? `<div class="${b.c('ryear')}">${b.t('year')}</div>` : ''}<div class="${b.c('rtitle')}">${b.t('title')}</div>${
        wish ? `<div class="${b.c('rwish')}">${b.t('wish')}</div>` : ''
      }</div>`,
    );
    // Blossoms framing the reveal.
    const fl = b.by({ portrait: 260, square: 200, landscape: 220 });
    const flowers: [number, number, number][] = b.by({
      portrait: [
        [120, 260, 1],
        [960, 420, 0.8],
        [140, 1600, 0.9],
        [930, 1720, 1.1],
      ],
      square: [
        [110, 140, 0.9],
        [970, 180, 0.7],
        [120, 930, 0.8],
        [960, 920, 1],
      ],
      landscape: [
        [200, 180, 1],
        [1720, 200, 0.8],
        [220, 900, 0.8],
        [1700, 880, 1],
      ],
    });
    flowers.forEach(([x, y, sc], i) => {
      box(b, `fl${i}`, x - (fl * sc) / 2, y - (fl * sc) / 2, fl * sc, fl * sc, 'z-index:5;opacity:0');
      b.add(`<div class="${b.c(`fl${i}`)} ${b.c('fl')}">${svg('-60 -60 120 120', blossom(0, 0, 55, i % 2 ? '#ffffff' : '#f9b6c8', '#ffd166'))}</div>`);
    });

    b.add(burst(b, 'confetti', { count: b.by({ portrait: 46, square: 34, landscape: 44 }), colors: [gold, '#ffffff', '#f9b6c8', '#ef476f', '#8ecae6'], x: cx, y: cy, radius: b.by({ portrait: 700, square: 520, landscape: 820 }), size: [16, 30], atAbs: reveal }));

    b.fromTo('night', { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0);
    b.fromTo('ring', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.7, ease: 'back.out(1.6)' }, 0.1);
    b.fromTo('top', { opacity: 0, y: -b.px(30) }, { opacity: 1, y: 0, duration: 0.6, ease: 'power2.out' }, 0.2);
    b.toAbs('ring', { opacity: 0, scale: 1.8, duration: 0.5, ease: 'power2.in' }, reveal - 0.1);
    b.toAbs('top', { opacity: 0, y: -b.px(40), duration: 0.4 }, reveal - 0.2);
    b.toAbs('halo', { opacity: 0, duration: 0.5 }, reveal);
    b.toAbs('stars-layer', { opacity: 0, duration: 0.6 }, reveal);
    b.toAbs('day', { opacity: 1, duration: 0.6, ease: 'power2.out' }, reveal);
    b.fromToAbs('reveal', { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.8, ease: 'back.out(2)' }, reveal + 0.05);
    b.fromToAbs('fl', { opacity: 0, scale: 0, rotation: -90 }, { opacity: 1, scale: 1, rotation: 0, duration: 0.9, ease: 'back.out(1.8)', stagger: 0.08 }, reveal + 0.15);
  },
});
