import { toPersianDigits } from '@tadvingari/shared';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, centerStack, words } from '../kit/fx';
import { color, text } from '../kit/params';
import { defineScene } from '../kit/scene';

const STEP_KEYS = ['step1', 'step2', 'step3', 'step4'] as const;

/** Step-by-step list: numbered steps reveal one after another along a growing connector. */
export const eduStepList = defineScene({
  meta: {
    id: 'scene.edu-step-list',
    category: 'education',
    nameFa: 'مراحل گام‌به‌گام',
    descriptionFa: 'فهرست مراحل شماره‌دار که یکی‌یکی ظاهر می‌شوند؛ برای آموزش‌ها، دستور پخت و راهنمای خرید.',
    tags: ['آموزشی', 'مراحل', 'گام به گام', 'فهرست', 'راهنما', 'آموزش', 'دستور', 'لیست'],
    premium: false,
    defaultDuration: 7,
  },
  params: [
    text('kicker', 'متن کوچک', 'آموزش سریع', 24),
    text('title', 'عنوان', 'چطور یک پست جذاب بسازیم؟', 50),
    text('step1', 'مرحلهٔ ۱', 'مخاطب هدفت را بشناس', 60),
    text('step2', 'مرحلهٔ ۲', 'یک تیتر کوتاه و گیرا بنویس', 60),
    text('step3', 'مرحلهٔ ۳', 'از رنگ‌های برندت استفاده کن', 60, { helpFa: 'برای حذف مرحله، خالی بگذارید.' }),
    text('step4', 'مرحلهٔ ۴', 'با یک دعوت به اقدام تمامش کن', 60, { helpFa: 'برای حذف مرحله، خالی بگذارید.' }),
    color('bg', 'رنگ پس‌زمینه', '#f4f1ff'),
    color('accent', 'رنگ تأکید', '#6c4cf5'),
    color('accent2', 'رنگ دوم', '#ff8a3d'),
  ],
  swatch: ['#f4f1ff', '#6c4cf5', '#ff8a3d', '#1c1640'],
  brandColors: { accent: 0, accent2: 1 },
  build(b) {
    const bg = b.color('bg');
    const accent = b.color('accent');
    const a2 = b.color('accent2');
    const ink = b.on(bg, '#1c1640', '#ffffff');
    const { W, H } = b.f;
    const steps = STEP_KEYS.filter((k) => b.text(k));
    const n = Math.max(1, steps.length);
    const L = b.by({
      portrait: { head: [80, 140, 920, 420], list: [90, 600, 900, 1180], num: 120, step: 54, titleMax: 110 },
      square: { head: [70, 50, 940, 300], list: [90, 360, 900, 660], num: 90, step: 42, titleMax: 76 },
      landscape: { head: [1040, 120, 800, 840], list: [100, 110, 900, 860], num: 104, step: 44, titleMax: 96 },
    });
    const [hx, hy, hw, hh] = L.head as [number, number, number, number];
    const [lx, ly, lw, lh] = L.list as [number, number, number, number];
    const title = b.text('title');
    const titleSize = fitFontSize(title, { boxWidth: hw, max: L.titleMax, min: 46, maxLines: b.f.landscape ? 3 : 2 });
    const rowH = Math.min(lh / n, L.num * 2.1);
    const listTop = ly + (lh - rowH * n) / 2;
    const numS = L.num;
    const lineX = lx + lw - numS / 2; // RTL: numbers on the right
    const stepSize = Math.min(L.step, fitFontSize(steps.map((k) => b.text(k)).reduce((a, s) => (s.length > a.length ? s : a), ''), { boxWidth: lw - numS - 60, max: L.step, min: 28, maxLines: 2, charEm: 0.42 }));
    // Sequential reveal timings spread over the clip.
    const first = 1.2;
    const gap = Math.min(1.1, Math.max(0.5, (b.D * 0.75 - first) / n));

    b.add(backdrop(b, 'bg', `linear-gradient(170deg,${lighten(bg, 0.4)},${bg} 50%,${darken(bg, 0.06)})`));
    b.style(
      `.${b.c('blob1')}{position:absolute;width:${b.u(700)};height:${b.u(700)};border-radius:50%;left:${b.u(W - 420)};top:${b.u(-260)};background:${alpha(accent, 0.14)}}` +
        `.${b.c('blob2')}{position:absolute;width:${b.u(520)};height:${b.u(520)};border-radius:50%;left:${b.u(-220)};top:${b.u(H - 300)};background:${alpha(a2, 0.16)}}`,
    );
    b.add(`<div class="${b.c('blob1')}"></div><div class="${b.c('blob2')}"></div>`);

    centerStack(b, 'head', hx, hy, hw, hh, { gap: 16, align: b.f.landscape ? 'start' : 'center' });
    b.style(
      `.${b.c('kicker')}{font-size:${b.u(L.step * 0.85)};font-weight:800;color:${a2}}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.3;color:${ink};text-wrap:balance}` +
        `.${b.c('uline')}{width:${b.u(160)};height:${b.u(12)};border-radius:99px;background:${accent};transform-origin:100% 50%}`,
    );
    const kicker = b.text('kicker');
    b.add(
      `<div class="${b.c('head')}">${kicker ? `<div class="${b.c('kicker')}">${b.t('kicker')}</div>` : ''}<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.2, reveal: 'rise', stagger: 0.07 })}</div><div class="${b.c('uline')}"></div></div>`,
    );

    // Connector line behind the numbers.
    const lineTop = listTop + rowH / 2;
    const lineLen = rowH * (n - 1);
    b.style(
      `.${b.c('line')}{position:absolute;left:${b.u(lineX - 5)};top:${b.u(lineTop)};width:${b.u(10)};height:${b.u(lineLen)};border-radius:99px;background:${alpha(accent, 0.25)};z-index:2;overflow:hidden}` +
        `.${b.c('linefill')}{width:100%;height:100%;background:linear-gradient(180deg,${accent},${a2});transform-origin:50% 0}` +
        `.${b.c('row')}{position:absolute;left:${b.u(lx)};width:${b.u(lw)};height:${b.u(rowH)};display:flex;align-items:center;gap:${b.u(36)};z-index:3}` +
        `.${b.c('num')}{flex:none;width:${b.u(numS)};height:${b.u(numS)};border-radius:50%;background:${accent};color:#fff;display:flex;align-items:center;justify-content:center;font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(numS * 0.5)};box-shadow:0 0 0 ${b.u(10)} ${lighten(bg, 0.4)},0 ${b.u(14)} ${b.u(30)} ${alpha(accent, 0.4)}}` +
        `.${b.c('card')}{flex:1;min-width:0;background:#fff;border-radius:${b.u(28)};padding:${b.u(numS * 0.22)} ${b.u(36)};font-size:${b.u(stepSize)};font-weight:700;line-height:1.5;color:#1c1640;box-shadow:0 ${b.u(12)} ${b.u(30)} ${alpha('#1c1640', 0.1)};border-right:${b.u(10)} solid ${a2}}`,
    );
    if (n > 1) b.add(`<div class="${b.c('line')}"><div class="${b.c('linefill')}"></div></div>`);
    steps.forEach((key, i) => {
      b.style(`.${b.c(`row${i}`)}{top:${b.u(listTop + i * rowH)}}`);
      b.add(
        `<div class="${b.c('row')} ${b.c(`row${i}`)}"><div class="${b.c('num')} ${b.c(`num${i}`)}">${toPersianDigits(i + 1)}</div><div class="${b.c('card')} ${b.c(`card${i}`)}">${b.t(key)}</div></div>`,
      );
    });
    void H;

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo(['blob1', 'blob2'], { scale: 0 }, { scale: 1, duration: 1.2, ease: 'power3.out', stagger: 0.15 }, 0);
    b.loop('blob1', { scale: 1.08 }, 1.2, 2.2);
    if (kicker) b.fromTo('kicker', { opacity: 0, y: b.px(20) }, { opacity: 1, y: 0, duration: 0.4 }, 0.1);
    b.fromTo('uline', { scaleX: 0 }, { scaleX: 1, duration: 0.6, ease: 'power3.out' }, 0.8);
    if (n > 1) b.fromTo('linefill', { scaleY: 0 }, { scaleY: 1, duration: gap * (n - 1), ease: 'none' }, first + 0.2);
    steps.forEach((_, i) => {
      const t = first + i * gap;
      b.fromTo(`num${i}`, { opacity: 0, scale: 0, rotation: -120 }, { opacity: 1, scale: 1, rotation: 0, duration: 0.55, ease: 'back.out(2.2)' }, t);
      b.fromTo(`card${i}`, { opacity: 0, x: b.px(80) }, { opacity: 1, x: 0, duration: 0.55, ease: 'power3.out' }, t + 0.12);
    });
  },
});
