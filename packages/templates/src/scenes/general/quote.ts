import { cornerOrnament, girihPattern, quoteMark } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, words } from '../kit/fx';
import { color, select, text, textarea } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Quote card: big guillemet, the quote revealed word by word, author line with a rule. */
export const generalQuote = defineScene({
  meta: {
    id: 'scene.general-quote',
    category: 'general',
    nameFa: 'نقل‌قول',
    descriptionFa: 'کارت نقل‌قول یا جملهٔ انگیزشی با نمایش کلمه‌به‌کلمه و نام گوینده؛ برای پست‌های الهام‌بخش و شعر.',
    tags: ['نقل قول', 'جمله', 'انگیزشی', 'شعر', 'سخن بزرگان', 'متن', 'عمومی', 'الهام'],
    premium: false,
    defaultDuration: 6,
  },
  params: [
    textarea('quote', 'متن نقل‌قول', 'تو برای خود هر آنچه بخواهی می‌توانی باشی؛ فقط باید شروع کنی.', 200),
    text('author', 'گوینده', 'ناشناس', 40),
    select('style', 'سبک', 'classic', [
      ['classic', 'کلاسیک ایرانی'],
      ['modern', 'مدرن'],
    ]),
    color('bg', 'رنگ پس‌زمینه', '#0f2b3c'),
    color('accent', 'رنگ تأکید', '#e9b949'),
  ],
  swatch: ['#0f2b3c', '#e9b949', '#f5efe0', '#ffffff'],
  brandColors: { bg: 0, accent: 1 },
  build(b) {
    const bg = b.color('bg');
    const accent = b.color('accent');
    const fg = b.on(bg, '#1b1b1b', '#f8f3e6');
    const { W, H } = b.f;
    const classic = b.select('style') === 'classic';
    const quote = b.text('quote');
    const pad = b.by({ portrait: 100, square: 110, landscape: 200 });
    const qw = W - pad * 2;
    const qSize = fitFontSize(quote, { boxWidth: qw, max: b.by({ portrait: 112, square: 72, landscape: 76 }), min: 40, maxLines: b.by({ portrait: 6, square: 4, landscape: 4 }) });
    const markS = b.by({ portrait: 220, square: 150, landscape: 170 });

    b.add(backdrop(b, 'bg', `radial-gradient(90% 70% at 50% 40%,${lighten(bg, 0.12)} 0%,${bg} 60%,${darken(bg, 0.35)} 100%)`));
    if (classic) {
      b.add(backdrop(b, 'pat', girihPattern(accent, 0.1, 160)));
      const cs = b.by({ portrait: 220, square: 180, landscape: 200 });
      const inset = 40;
      const corners: [string, number, number, number][] = [
        ['c0', inset, inset, 0],
        ['c1', W - inset - cs, inset, 90],
        ['c2', W - inset - cs, H - inset - cs, 180],
        ['c3', inset, H - inset - cs, 270],
      ];
      for (const [n, x, y, rot] of corners) {
        box(b, n, x, y, cs, cs, 'z-index:2');
        box(b, `${n}i`, 0, 0, cs, cs, `transform:rotate(${rot}deg)`);
        b.add(`<div class="${b.c(n)}"><div class="${b.c(`${n}i`)}">${cornerOrnament(accent)}</div></div>`);
      }
      box(b, 'frame', inset + 20, inset + 20, W - 2 * inset - 40, H - 2 * inset - 40, `border:${b.u(3)} solid ${alpha(accent, 0.5)};border-radius:${b.u(12)};z-index:1`);
      b.add(`<div class="${b.c('frame')}"></div>`);
    } else {
      b.style(
        `.${b.c('slab')}{position:absolute;left:${b.u(W * 0.62)};top:0;width:${b.u(W * 0.38)};height:100%;background:${alpha(accent, 0.14)};z-index:1}` +
          `.${b.c('circle')}{position:absolute;left:${b.u(-W * 0.12)};top:${b.u(H * 0.62)};width:${b.u(W * 0.45)};height:${b.u(W * 0.45)};border-radius:50%;border:${b.u(30)} solid ${alpha(accent, 0.2)};z-index:1}`,
      );
      b.add(`<div class="${b.c('slab')}"></div><div class="${b.c('circle')}"></div>`);
    }

    b.style(
      `.${b.c('stack')}{position:absolute;left:${b.u(pad)};width:${b.u(qw)};top:0;height:100%;display:flex;flex-direction:column;justify-content:center;align-items:${classic ? 'center' : 'flex-start'};gap:${b.u(30)};text-align:${classic ? 'center' : 'right'};z-index:4}` +
        `.${b.c('mark')}{width:${b.u(markS)};height:${b.u(markS * 0.83)}}` +
        `.${b.c('quote')}{font-family:${b.fonts.heading};font-weight:${classic ? 700 : 900};font-size:${b.u(qSize)};line-height:1.65;color:${fg};text-wrap:balance}` +
        `.${b.c('by')}{display:flex;align-items:center;gap:${b.u(20)};font-size:${b.u(Math.max(34, qSize * 0.55))};font-weight:700;color:${accent}}` +
        `.${b.c('rule')}{width:${b.u(110)};height:${b.u(5)};border-radius:99px;background:${accent};transform-origin:${classic ? '50%' : '100%'} 50%}`,
    );
    const author = b.text('author');
    b.add(
      `<div class="${b.c('stack')}"><div class="${b.c('mark')}">${quoteMark(accent)}</div><div class="${b.c('quote')}">${words(b, quote, 'quote', {
        at: 0.6,
        reveal: 'blur',
        stagger: Math.max(0.03, Math.min(0.12, 2.4 / Math.max(1, quote.split(/\s+/).length))),
        duration: 0.6,
      })}</div>` +
        (author ? `<div class="${b.c('by')}"><span class="${b.c('rule')}"></span><span class="${b.c('author')}">${b.t('author')}</span>${classic ? `<span class="${b.c('rule')}"></span>` : ''}</div>` : '') +
        `</div>`,
    );

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.4 }, 0);
    if (classic) {
      b.fromTo('pat', { opacity: 0 }, { opacity: 1, duration: 1.2 }, 0);
      b.drift('pat', { scale: 1 }, { scale: 1.08 });
      b.fromTo(['c0', 'c1', 'c2', 'c3'], { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.8, ease: 'back.out(1.6)', stagger: 0.1 }, 0.1);
      b.fromTo('frame', { opacity: 0, scale: 1.05 }, { opacity: 1, scale: 1, duration: 0.8 }, 0.2);
    } else {
      b.fromTo('slab', { scaleX: 0 }, { scaleX: 1, duration: 0.8, ease: 'expo.out' }, 0);
      b.fromTo('circle', { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 1, ease: 'power3.out' }, 0.2);
      b.drift('circle', { rotation: 0 }, { rotation: 40 });
    }
    b.fromTo('mark', { opacity: 0, scale: 0.3, rotation: -20 }, { opacity: 1, scale: 1, rotation: 0, duration: 0.7, ease: 'back.out(2.2)' }, 0.2);
    if (author) {
      b.fromTo('rule', { scaleX: 0 }, { scaleX: 1, duration: 0.6, ease: 'power3.out' }, 3.0);
      b.fromTo('author', { opacity: 0, y: b.px(16) }, { opacity: 1, y: 0, duration: 0.5 }, 3.1);
    }
  },
});
