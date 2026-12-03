import { bell, sparkle } from '../kit/art';
import { alpha, darken, lighten } from '../kit/color';
import { fitFontSize } from '../kit/format';
import { backdrop, box, cta, particles, words } from '../kit/fx';
import { color, text } from '../kit/params';
import { defineScene } from '../kit/scene';

/** Event / announcement card: ringing bell, headline, and date, time and place info rows. */
export const generalAnnouncement = defineScene({
  meta: {
    id: 'scene.general-announcement',
    category: 'general',
    nameFa: 'اطلاعیه و رویداد',
    descriptionFa: 'اطلاع‌رسانی رویداد، وبینار یا افتتاحیه با زنگ متحرک، عنوان و ردیف‌های تاریخ، ساعت و مکان.',
    tags: ['اطلاعیه', 'رویداد', 'وبینار', 'افتتاحیه', 'دعوت', 'تاریخ', 'لایو', 'عمومی', 'خبر'],
    premium: false,
    defaultDuration: 6,
  },
  params: [
    text('kicker', 'متن کوچک', 'خبر مهم', 20),
    text('title', 'عنوان', 'لایو ویژهٔ پرسش و پاسخ', 50),
    text('date', 'تاریخ', 'پنجشنبه ۲۰ آذر', 30),
    text('time', 'ساعت', 'ساعت ۲۱', 20),
    text('place', 'مکان', 'لایو اینستاگرام', 40),
    text('cta', 'دکمه', 'یادآوری را روشن کنید', 30),
    color('bg', 'رنگ پس‌زمینه', '#1e1b4b'),
    color('accent', 'رنگ تأکید', '#facc15'),
    color('accent2', 'رنگ دوم', '#f472b6'),
  ],
  swatch: ['#1e1b4b', '#facc15', '#f472b6', '#ffffff'],
  brandColors: { bg: 0, accent: 1 },
  build(b) {
    const bg = b.color('bg');
    const accent = b.color('accent');
    const a2 = b.color('accent2');
    const fg = b.on(bg, '#1e1b4b', '#ffffff');
    const { W, H } = b.f;
    const L = b.by({
      portrait: { bell: [W / 2, 330, 260], stack: [80, 520, 920, 1250], titleMax: 120, row: 50, rowW: 760 },
      square: { bell: [150, 180, 170], stack: [80, 80, 920, 920], titleMax: 84, row: 38, rowW: 620 },
      landscape: { bell: [400, H / 2, 320], stack: [760, 80, 1060, 920], titleMax: 100, row: 42, rowW: 720 },
    });
    const [bcx, bcy, bs] = L.bell as [number, number, number];
    const [sx, sy, sw, sh] = L.stack as [number, number, number, number];
    const center = b.f.portrait;
    const title = b.text('title');
    const titleSize = fitFontSize(title, { boxWidth: b.f.square ? sw - 260 : sw, max: L.titleMax, min: 48, maxLines: 2 });

    b.add(backdrop(b, 'bg', `linear-gradient(160deg,${lighten(bg, 0.12)} 0%,${bg} 50%,${darken(bg, 0.35)} 100%)`));
    b.add(backdrop(b, 'rays', `repeating-conic-gradient(from 0deg at ${Math.round((bcx / W) * 100)}% ${Math.round((bcy / H) * 100)}%,${alpha(fg, 0.05)} 0deg 8deg,transparent 8deg 20deg)`));
    // Bell with sound waves.
    box(b, 'bell', bcx - bs / 2, bcy - (bs * 108) / 100 / 2, bs, (bs * 108) / 100, 'z-index:3;transform-origin:50% 0');
    b.add(`<div class="${b.c('bell')}">${bell(accent)}</div>`);
    for (let i = 0; i < 2; i++) {
      const ws = bs * (1.45 + i * 0.45);
      box(b, `wave${i}`, bcx - ws / 2, bcy - ws / 2, ws, ws, `border-radius:50%;border:${b.u(8 - i * 2)} solid ${alpha(a2, 0.7 - i * 0.25)};z-index:2;-webkit-mask:linear-gradient(90deg,#000 22%,transparent 22% 78%,#000 78%);mask:linear-gradient(90deg,#000 22%,transparent 22% 78%,#000 78%)`);
      b.add(`<div class="${b.c(`wave${i}`)}"></div>`);
    }
    const sp = bs * 0.3;
    box(b, 'sp1', bcx + bs * 0.55, bcy - bs * 0.75, sp, sp, 'z-index:3');
    box(b, 'sp2', bcx - bs * 0.85, bcy - bs * 0.45, sp * 0.7, sp * 0.7, 'z-index:3');
    b.add(`<div class="${b.c('sp1')}">${sparkle(accent)}</div><div class="${b.c('sp2')}">${sparkle(a2)}</div>`);

    const ri = L.row * 1.7;
    b.style(
      `.${b.c('stack')}{position:absolute;left:${b.u(sx)};top:${b.u(sy)};width:${b.u(sw)};height:${b.u(sh)};display:flex;flex-direction:column;justify-content:center;align-items:${center ? 'center' : 'flex-start'};gap:${b.u(24)};text-align:${center ? 'center' : 'right'};z-index:5}` +
        `.${b.c('kicker')}{font-size:${b.u(L.row * 0.95)};font-weight:800;color:${bg};background:${accent};padding:${b.u(6)} ${b.u(28)};border-radius:${b.u(12)}}` +
        `.${b.c('title')}{font-family:${b.fonts.heading};font-weight:900;font-size:${b.u(titleSize)};line-height:1.3;color:${fg};text-wrap:balance}` +
        `.${b.c('rows')}{display:flex;flex-direction:column;gap:${b.u(16)};width:${b.u(Math.min(L.rowW, sw))};margin-top:${b.u(10)}}` +
        `.${b.c('row')}{display:flex;align-items:center;gap:${b.u(22)};background:${alpha(fg, 0.08)};border:${b.u(2)} solid ${alpha(fg, 0.14)};border-radius:${b.u(24)};padding:${b.u(14)} ${b.u(20)};font-size:${b.u(L.row)};font-weight:700;color:${fg}}` +
        `.${b.c('ri')}{flex:none;width:${b.u(ri)};height:${b.u(ri)};border-radius:${b.u(16)};background:${a2};display:flex;align-items:center;justify-content:center}` +
        `.${b.c('ri')} svg{width:62%;height:62%}`,
    );
    const icon = {
      date: `<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3" fill="none" stroke="#fff" stroke-width="2.4"/><path d="M3 10 H21 M8 3 V7 M16 3 V7" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`,
      time: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="#fff" stroke-width="2.4"/><path d="M12 7 V12 L15.5 14" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>`,
      place: `<svg viewBox="0 0 24 24"><path d="M12 22 C6 15 5 12 5 9.5 A7 7 0 0 1 19 9.5 C19 12 18 15 12 22 Z" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/><circle cx="12" cy="9.5" r="2.6" fill="#fff"/></svg>`,
    } as const;
    const rows = (['date', 'time', 'place'] as const).filter((k) => b.text(k));
    const kicker = b.text('kicker');
    const ctaText = b.text('cta');
    b.add(
      `<div class="${b.c('stack')}">${kicker ? `<div class="${b.c('kicker')}">${b.t('kicker')}</div>` : ''}<div class="${b.c('title')}">${words(b, title, 'title', { at: 0.6, reveal: 'rise', stagger: 0.08 })}</div>` +
        (rows.length
          ? `<div class="${b.c('rows')}">${rows.map((k) => `<div class="${b.c('row')} ${b.c(`row-${k}`)}"><span class="${b.c('ri')}">${icon[k]}</span><span>${b.t(k)}</span></div>`).join('')}</div>`
          : '') +
        (ctaText ? `<div>${cta(b, 'cta', ctaText, { bg: accent, fg: darken(bg, 0.2), size: L.row * 0.95, at: 2.4 })}</div>` : '') +
        `</div>`,
    );
    b.add(
      particles(b, 'conf', {
        count: b.by({ portrait: 16, square: 10, landscape: 14 }),
        shapes: ['confetti', 'dot', 'star'],
        colors: [accent, a2, '#ffffff'],
        size: [10, 24],
        drift: { x: [-20, 20], y: [40, 120] },
        spin: [60, 240],
        opacity: [0.5, 0.9],
        at: 0.3,
        z: 1,
      }),
    );

    b.fromTo('bg', { opacity: 0 }, { opacity: 1, duration: 0.3 }, 0);
    b.fromTo('bell', { opacity: 0, scale: 0.3 }, { opacity: 1, scale: 1, duration: 0.6, ease: 'back.out(2.2)' }, 0.1);
    b.to('bell', { rotation: 14, duration: 0.12, yoyo: true, repeat: 7, ease: 'sine.inOut' }, 0.7);
    b.loop('bell', { rotation: -6 }, 1.8, 0.8);
    b.fromTo(['wave0', 'wave1'], { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.5, stagger: 0.12 }, 0.7);
    b.loop(['wave0', 'wave1'], { scale: 1.1, opacity: 0.4 }, 1.3, 0.6);
    b.fromTo(['sp1', 'sp2'], { opacity: 0, scale: 0, rotation: -90 }, { opacity: 1, scale: 1, rotation: 0, duration: 0.6, ease: 'back.out(2)', stagger: 0.15 }, 0.5);
    if (kicker) b.fromTo('kicker', { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(2.4)' }, 0.3);
    rows.forEach((k, i) => b.fromTo(`row-${k}`, { opacity: 0, x: b.px(80) }, { opacity: 1, x: 0, duration: 0.5, ease: 'power3.out' }, 1.3 + i * 0.2));
  },
});
