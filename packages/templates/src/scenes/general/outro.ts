import { bell, bookmark, heart } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, logoOr, particles, words } from '../kit/fx';
import { color, logoParam, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Outro: thanks message, page handle with a follow button and like/save/notify icons. */
export const generalOutro = defineScene({
  meta: {
    id: 'scene.general-outro',
    category: 'general',
    nameFa: 'پایان ویدیو و دعوت به فالو',
    descriptionFa: 'پایان‌بندی ویدیو با تشکر، آیدی پیج، دکمهٔ دنبال کردن و آیکون‌های لایک، ذخیره و اعلان.',
    tags: ['اوترو', 'پایان', 'فالو', 'دنبال کردن', 'لایک', 'ذخیره', 'اینستاگرام', 'عمومی', 'تشکر'],
    premium: false,
    defaultDuration: 5,
  },
  params: [
    logoParam(),
    text('title', 'عنوان', 'ممنون که تا آخر دیدی!', 40),
    text('subtitle', 'توضیح', 'برای آموزش‌های بیشتر ما را دنبال کن', 60),
    text('handle', 'آیدی پیج', '@yourpage', 30),
    text('follow', 'متن دکمه', 'دنبال کردن', 20),
    color('bg', 'رنگ پس‌زمینه', '#fdf2f8'),
    color('accent', 'رنگ تأکید', '#e1306c'),
    color('accent2', 'رنگ دوم', '#f77737'),
  ],
  swatch: ['#fdf2f8', '#e1306c', '#f77737', '#1f1235'],
  brandColors: { accent: 0, accent2: 1 },
  build(b) {
    const bg = b.color('bg');
    const accent = b.color('accent');
    const a2 = b.color('accent2');
    const ink = b.on(bg, '#1f1235', '#ffffff');
    const { W, H } = b.f;
    const title = b.text('title');
    const L = b.by({
      portrait: { card: [80, 360, 920, 1140], avatar: 300, titleMax: 112, icons: [W / 2, 1660, 150] },
      square: { card: [150, 90, 780, 700], avatar: 160, titleMax: 70, icons: [W / 2, 900, 100] },
      landscape: { card: [520, 80, 880, 720], avatar: 170, titleMax: 76, icons: [W / 2, 930, 96] },
    });
    const [cx, cy, cw, ch] = L.card as [number, number, number, number];
    const [ix, iy, is] = L.icons as [number, number, number];
    const av = L.avatar;
    const titleSize = fitFontSize(title, { boxWidth: cw - 120, max: L.titleMax, min: 44, maxLines: 2 });

    b.add(backdrop(b, 'bg', `linear-gradient(160deg,${lighten(bg, 0.5)},${bg} 55%,${darken(bg, 0.05)})`));
    b.style(
      `.${b.c('blob')}{position:absolute;border-radius:50%;filter:blur(${b.u(10)})}` +
        `.${b.c('blobA')}{width:${b.u(620)};height:${b.u(620)};left:${b.u(W - 380)};top:${b.u(-200)};background:${alpha(accent, 0.22)}}` +
        `.${b.c('blobB')}{width:${b.u(560)};height:${b.u(560)};left:${b.u(-240)};top:${b.u(H - 360)};background:${alpha(a2, 0.22)}}`,
    );
    b.add(`<div class="${b.c('blob')} ${b.c('blobA')}"></div><div class="${b.c('blob')} ${b.c('blobB')}"></div>`);

    // Profile card.
    const grad = `linear-gradient(45deg,${a2},${accent} 55%,${darken(accent, 0.2)})`;
    b.style(
      `.${b.c('card')}{position:absolute;left:${b.u(cx)};top:${b.u(cy)};width:${b.u(cw)};height:${b.u(ch)};z-index:3}` +
        `.${b.c('cin')}{position:absolute;inset:0;border-radius:${b.u(56)};background:#fff;box-shadow:0 ${b.u(30)} ${b.u(80)} ${alpha(accent, 0.25)};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${b.u(22)};padding:${b.u(50)};text-align:center}` +
        `.${b.c('ring')}{width:${b.u(av)};height:${b.u(av)};border-radius:50%;padding:${b.u(av * 0.045)};background:${grad}}` +
        `.${b.c('avatar')}{width:100%;height:100%;border-radius:50%;background:#fff;border:${b.u(av * 0.035)} solid #fff;position:relative;overflow:hidden}` +
        `.${b.c('logo')}{position:absolute;inset:10%}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.3;color:#1f1235;text-wrap:balance}` +
        `.${b.c('sub')}{font-size:${b.u(L.titleMax * 0.48)};font-weight:500;color:${alpha('#1f1235', 0.7)};text-wrap:balance}` +
        `.${b.c('handle')}{direction:ltr;font-size:${b.u(L.titleMax * 0.5)};font-weight:800;color:${accent}}` +
        `.${b.c('follow')}{position:relative;overflow:hidden;font-family:${b.fonts.heading};font-size:${b.u(L.titleMax * 0.5)};font-weight:800;color:#fff;background:${grad};padding:${b.u(16)} ${b.u(70)};border-radius:${b.u(20)}}` +
        `.${b.c('followed')}{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#efefef;color:#1f1235;opacity:0}`,
    );
    const logoUrl = b.logo();
    const handle = b.text('handle');
    const initial = [...(handle.replace(/^@/, '') || title)][0]?.toUpperCase() ?? '';
    b.style(`.${b.c('mono')}{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(av * 0.42)};color:${accent}}`);
    const sub = b.text('subtitle');
    const follow = b.text('follow');
    b.add(
      `<div class="${b.c('card')}"><div class="${b.c('cin')}"><div class="${b.c('ring')}"><div class="${b.c('avatar')}">${
        logoUrl ? logoOr(b, 'logo', logoUrl, '', accent, '#fff') : `<div class="${b.c('mono')}">${initial}</div>`
      }</div></div>` +
        (handle ? `<div class="${b.c('handle')}">${b.t('handle')}</div>` : '') +
        `<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.8, reveal: 'rise', stagger: 0.08, duration: 0.6 })}</div>` +
        (sub ? `<div class="${b.c('sub')}">${b.t('subtitle')}</div>` : '') +
        (follow ? `<div class="${b.c('follow')}">${b.t('follow')}<div class="${b.c('followed')}">دنبال می‌کنید</div></div>` : '') +
        `</div></div>`,
    );

    // Icon row: like, save, notify.
    const icons: [string, string][] = [
      ['ic-heart', heart(accent)],
      ['ic-save', bookmark('#1f1235')],
      ['ic-bell', bell(a2)],
    ];
    const gapI = is * 1.6;
    icons.forEach(([n, svg], i) => {
      box(b, n, ix - is / 2 + (i - 1) * gapI, iy - is / 2, is, is, `z-index:4;background:#fff;border-radius:50%;padding:${b.u(is * 0.22)};box-shadow:0 ${b.u(12)} ${b.u(30)} ${alpha('#1f1235', 0.12)}`);
      b.add(`<div class="${b.c(n)}">${svg}</div>`);
    });
    b.add(
      particles(b, 'hearts', {
        count: b.by({ portrait: 12, square: 8, landscape: 10 }),
        shapes: ['heart', 'dot'],
        colors: [accent, a2, alpha(accent, 0.5)],
        size: [18, 40],
        area: { x: [5, 95], y: [55, 100] },
        drift: { x: [-30, 30], y: [-260, -140] },
        opacity: [0.5, 0.9],
        at: 1.5,
        z: 2,
      }),
    );

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo('blob', { scale: 0.3, opacity: 0 }, { scale: 1, opacity: 1, duration: 1.2, ease: 'power3.out', stagger: 0.1 }, 0);
    b.fromTo('card', { opacity: 0, y: b.px(200), scale: 0.9 }, { opacity: 1, y: 0, scale: 1, duration: 0.8, ease: 'back.out(1.5)' }, 0.1);
    b.fromTo('ring', { scale: 0, rotation: -90 }, { scale: 1, rotation: 0, duration: 0.7, ease: 'back.out(2)' }, 0.4);
    if (handle) b.fromTo('handle', { opacity: 0, y: b.px(16) }, { opacity: 1, y: 0, duration: 0.4 }, 0.6);
    if (sub) b.fromTo('sub', { opacity: 0 }, { opacity: 1, duration: 0.5 }, 1.3);
    if (follow) {
      b.fromTo('follow', { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(2.4)' }, 1.5);
      b.to('follow', { scale: 0.92, duration: 0.12, yoyo: true, repeat: 1 }, 2.6);
      b.fromTo('followed', { opacity: 0 }, { opacity: 1, duration: 0.2 }, 2.75);
    }
    icons.forEach(([n], i) => {
      b.fromTo(n, { opacity: 0, scale: 0, y: b.px(40) }, { opacity: 1, scale: 1, y: 0, duration: 0.5, ease: 'back.out(2.5)' }, 1.8 + i * 0.15);
      b.to(n, { scale: 1.2, duration: 0.15, yoyo: true, repeat: 1, ease: 'sine.inOut' }, 2.9 + i * 0.2);
    });
  },
});
