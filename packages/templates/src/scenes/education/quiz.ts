import { toPersianDigits } from '@tadvingari/shared';
import { checkCircle } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, burst, centerStack, particles, words } from '../kit/fx';
import { color, num, select, text, textarea } from '../kit/params';
import { defineScene } from '../kit/scene';

const OPTION_KEYS = ['option1', 'option2', 'option3', 'option4'] as const;
const OPTION_LETTERS = ['الف', 'ب', 'ج', 'د'];

/** Quiz: a question with up to four options, a countdown ring, then the correct answer lights up. */
export const eduQuiz = defineScene({
  meta: {
    id: 'scene.edu-quiz',
    category: 'education',
    nameFa: 'کوییز چهارگزینه‌ای',
    descriptionFa: 'سؤال چهارگزینه‌ای با تایمر شمارش معکوس و نمایش پاسخ درست؛ برای تعامل بیشتر در استوری و ریلز.',
    tags: ['آموزشی', 'کوییز', 'سؤال', 'مسابقه', 'تست', 'چهارگزینه‌ای', 'تعامل', 'چالش'],
    premium: false,
    defaultDuration: 8,
  },
  params: [
    text('kicker', 'متن کوچک', 'چالش امروز', 24),
    textarea('question', 'سؤال', 'پایتخت استرالیا کدام شهر است؟', 120),
    text('option1', 'گزینهٔ الف', 'سیدنی', 40),
    text('option2', 'گزینهٔ ب', 'کانبرا', 40),
    text('option3', 'گزینهٔ ج', 'ملبورن', 40),
    text('option4', 'گزینهٔ د', 'پرت', 40),
    select('correct', 'پاسخ درست', '2', [
      ['1', 'گزینهٔ الف'],
      ['2', 'گزینهٔ ب'],
      ['3', 'گزینهٔ ج'],
      ['4', 'گزینهٔ د'],
    ]),
    num('timer', 'زمان فکر کردن (ثانیه)', 3, 1, 9),
    text('reveal', 'متن پاسخ', 'جواب درست!', 24),
    color('bg', 'رنگ پس‌زمینه', '#0b3d91'),
    color('accent', 'رنگ تأکید', '#ffcc00'),
    color('right', 'رنگ پاسخ درست', '#22c55e'),
  ],
  swatch: ['#0b3d91', '#ffcc00', '#22c55e', '#ffffff'],
  brandColors: { bg: 0, accent: 1 },
  build(b) {
    const bg = b.color('bg');
    const accent = b.color('accent');
    const right = b.color('right');
    const fg = b.on(bg, '#0f1b33', '#ffffff');
    const { W, H } = b.f;
    const opts = OPTION_KEYS.map((k, i) => ({ key: k, i })).filter((o) => b.text(o.key));
    const correctIdx = Number(b.select('correct')) - 1;
    const L = b.by({
      portrait: { q: [80, 200, 920, 560], grid: [80, 880, 920, 760], cols: 1, timer: [W / 2, 1720, 150], qMax: 96, opt: 50 },
      square: { q: [70, 50, 940, 330], grid: [70, 400, 940, 470], cols: 2, timer: [W / 2, 960, 100], qMax: 70, opt: 40 },
      landscape: { q: [960, 120, 860, 760], grid: [100, 170, 800, 740], cols: 1, timer: [1390, 900, 110], qMax: 84, opt: 40 },
    });
    const [qx, qy, qw, qh] = L.q as [number, number, number, number];
    const [gx, gy, gw, gh] = L.grid as [number, number, number, number];
    const [tcx, tcy, ts] = L.timer as [number, number, number];
    const cols = L.cols;
    const rows = Math.ceil(Math.max(1, opts.length) / cols);
    const gapPx = 26;
    const cellW = (gw - gapPx * (cols - 1)) / cols;
    const cellH = Math.min((gh - gapPx * (rows - 1)) / rows, L.opt * 3);
    const gridTop = gy + (gh - (cellH * rows + gapPx * (rows - 1))) / 2;
    const question = b.text('question');
    const qSize = fitFontSize(question, { boxWidth: qw, max: L.qMax, min: 40, maxLines: b.f.landscape ? 5 : 3 });
    const timer = Math.round(b.num('timer'));
    // Choreography (absolute seconds): options in, countdown, reveal. Compressed for short clips.
    const optsIn = b.at(1.2);
    const countStart = Math.min(b.at(1.2 + opts.length * 0.2 + 0.4), b.end - 1.4);
    const step = Math.max(0.3, Math.min(1, (b.end - 1.2 - countStart) / Math.max(1, timer)));
    const revealAt = Math.min(b.end - 0.9, countStart + step * timer);

    b.add(backdrop(b, 'bg', `radial-gradient(90% 70% at 50% 0%,${lighten(bg, 0.22)} 0%,${bg} 55%,${darken(bg, 0.45)} 100%)`));
    b.add(backdrop(b, 'qm', `radial-gradient(${alpha(fg, 0.07)} ${b.u(5)},transparent ${b.u(6)}) 0 0/${b.u(60)} ${b.u(60)}`));
    b.add(
      particles(b, 'qs', {
        count: b.by({ portrait: 10, square: 7, landscape: 9 }),
        shapes: ['ring', 'dot', 'star'],
        colors: [alpha(fg, 0.35), accent],
        size: [16, 40],
        drift: { x: [-20, 20], y: [-40, 40] },
        spin: [30, 120],
        opacity: [0.3, 0.7],
        z: 1,
      }),
    );

    centerStack(b, 'qbox', qx, qy, qw, qh, { gap: 20, align: b.f.landscape ? 'start' : 'center' });
    b.style(
      `.${b.c('kicker')}{display:inline-flex;align-items:center;gap:${b.u(12)};font-size:${b.u(L.opt * 0.9)};font-weight:800;color:${darken(bg, 0.3)};background:${accent};padding:${b.u(8)} ${b.u(30)};border-radius:999px}` +
        `.${b.c('q')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(qSize)};line-height:1.4;color:${fg};text-wrap:balance}`,
    );
    const kicker = b.text('kicker');
    b.add(
      `<div class="${b.c('qbox')}">${kicker ? `<div class="${b.c('kicker')}">${b.t('kicker')}</div>` : ''}<div class="${b.c('q')}">${words(b, question, 'q', { at: 0.3, reveal: 'pop', stagger: 0.06, duration: 0.5 })}</div></div>`,
    );

    // Option cards.
    const optSize = Math.min(L.opt, cellH * 0.42);
    b.style(
      `.${b.c('opt')}{position:absolute;width:${b.u(cellW)};height:${b.u(cellH)};z-index:4}` +
        `.${b.c('oin')}{position:absolute;inset:0;display:flex;align-items:center;gap:${b.u(24)};padding:0 ${b.u(26)};border-radius:${b.u(cellH * 0.3)};background:#fff;color:#0f1b33;font-size:${b.u(optSize)};font-weight:800;box-shadow:0 ${b.u(10)} 0 ${alpha(darken(bg, 0.5), 0.6)}}` +
        `.${b.c('letter')}{flex:none;width:${b.u(cellH * 0.66)};height:${b.u(cellH * 0.66)};border-radius:50%;display:flex;align-items:center;justify-content:center;background:${alpha(bg, 0.12)};color:${bg};font-size:${b.u(optSize * 0.8)};font-weight:900}` +
        `.${b.c('olabel')}{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` +
        `.${b.c('good')}{position:absolute;inset:0;border-radius:${b.u(cellH * 0.3)};background:${right};display:flex;align-items:center;gap:${b.u(24)};padding:0 ${b.u(26)};color:#fff;font-size:${b.u(optSize)};font-weight:900;opacity:0}` +
        `.${b.c('tick')}{flex:none;width:${b.u(cellH * 0.66)};height:${b.u(cellH * 0.66)}}`,
    );
    opts.forEach((o, j) => {
      const col = j % cols;
      const row = Math.floor(j / cols);
      const x = gx + gw - cellW - col * (cellW + gapPx); // RTL: first column on the right
      const y = gridTop + row * (cellH + gapPx);
      b.style(`.${b.c(`opt${j}`)}{left:${b.u(x)};top:${b.u(y)}}`);
      const label = b.t(o.key);
      const isRight = o.i === correctIdx;
      b.add(
        `<div class="${b.c('opt')} ${b.c(`opt${j}`)}"><div class="${b.c('oin')} ${b.c(`oin${j}`)}"><span class="${b.c('letter')}">${OPTION_LETTERS[o.i]}</span><span class="${b.c('olabel')}">${label}</span></div>` +
          (isRight ? `<div class="${b.c('good')}"><span class="${b.c('tick')}">${checkCircle('#ffffff', right)}</span><span class="${b.c('olabel')}">${label}</span></div>` : '') +
          `</div>`,
      );
    });

    // Countdown ring.
    const r = 44;
    b.style(
      `.${b.c('timer')}{position:absolute;left:${b.u(tcx - ts / 2)};top:${b.u(tcy - ts / 2)};width:${b.u(ts)};height:${b.u(ts)};z-index:5}` +
        `.${b.c('tnum')}{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(ts * 0.42)};color:${fg}}` +
        `.${b.c('tn')}{position:absolute;opacity:0}`,
    );
    const nums = Array.from({ length: timer }, (_, i) => `<span class="${b.c('tn')} ${b.c(`tn${i}`)}">${toPersianDigits(timer - i)}</span>`).join('');
    b.add(
      `<div class="${b.c('timer')}"><svg viewBox="-50 -50 100 100" width="100%" height="100%"><circle r="${r}" fill="${alpha(darken(bg, 0.4), 0.5)}" stroke="${alpha(fg, 0.2)}" stroke-width="8"/>` +
        `<circle class="${b.c('ring')}" r="${r}" fill="none" stroke="${accent}" stroke-width="8" stroke-linecap="round" transform="rotate(-90)" pathLength="100" stroke-dasharray="100" stroke-dashoffset="0"/></svg><div class="${b.c('tnum')}">${nums}</div></div>`,
    );
    const revealText = b.text('reveal');
    b.style(
      `.${b.c('rev')}{position:absolute;left:0;width:100%;top:${b.u(tcy - ts * 0.35)};text-align:center;z-index:6;font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(ts * 0.48)};color:${accent};opacity:0;text-shadow:0 ${b.u(6)} 0 ${alpha(darken(bg, 0.5), 0.7)}}` +
        (b.f.landscape ? `.${b.c('rev')}{left:${b.u(qx)};width:${b.u(qw)}}` : ''),
    );
    if (revealText) b.add(`<div class="${b.c('rev')}">${b.t('reveal')}</div>`);
    const goodIdx = opts.findIndex((o) => o.i === correctIdx);
    if (goodIdx >= 0) {
      const col = goodIdx % cols;
      const row = Math.floor(goodIdx / cols);
      b.add(
        burst(b, 'conf', {
          count: b.by({ portrait: 26, square: 18, landscape: 22 }),
          colors: [accent, right, '#ffffff', '#ff6b6b'],
          x: gx + gw - cellW / 2 - col * (cellW + gapPx),
          y: gridTop + row * (cellH + gapPx) + cellH / 2,
          radius: cellW * 0.7,
          size: [12, 26],
          atAbs: revealAt + 0.1,
        }),
      );
    }
    void W;
    void H;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    if (kicker) b.fromTo('kicker', { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.45, ease: 'back.out(2.5)' }, 0.1);
    b.fromToAbs('opt', { opacity: 0, y: b.px(60), scale: 0.9 }, { opacity: 1, y: 0, scale: 1, duration: 0.5, ease: 'back.out(1.8)', stagger: 0.2 }, optsIn);
    b.fromToAbs('timer', { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.4, ease: 'back.out(2)' }, countStart - 0.3);
    b.toAbs('ring', { attr: { 'stroke-dashoffset': 100 }, duration: step * timer, ease: 'none' }, countStart);
    for (let i = 0; i < timer; i++) {
      const t = countStart + i * step;
      b.fromToAbs(`tn${i}`, { opacity: 0, scale: 1.6 }, { opacity: 1, scale: 1, duration: Math.min(0.25, step * 0.5), ease: 'power3.out' }, t);
      b.toAbs(`tn${i}`, { opacity: 0, duration: Math.min(0.12, step * 0.3) }, t + step - Math.min(0.12, step * 0.3));
    }
    // Reveal: timer leaves, wrong options dim, right option turns green and pulses.
    b.toAbs('timer', { opacity: 0, scale: 0.6, duration: 0.25 }, revealAt);
    if (revealText) b.fromToAbs('rev', { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(2.6)' }, revealAt + 0.15);
    opts.forEach((o, j) => {
      if (o.i === correctIdx) return;
      b.toAbs(`opt${j}`, { opacity: 0.35, scale: 0.96, duration: 0.35 }, revealAt);
    });
    if (goodIdx >= 0) {
      b.fromToAbs('good', { opacity: 0, scale: 0.9 }, { opacity: 1, scale: 1, duration: 0.35, ease: 'back.out(2)' }, revealAt);
      b.toAbs(`opt${goodIdx}`, { scale: 1.05, duration: 0.25, yoyo: true, repeat: 3, ease: 'sine.inOut' }, revealAt + 0.3);
    }
  },
});
