import { px, readableOn, withAlpha } from '../lib/css';
import { anchorCss } from '../lib/layout';
import { defineMotion } from '../lib/motion';
import { param } from '../lib/params';
import { firstLetter, linesToHtml } from '../lib/text';
import { escapeHtml } from '../util';

/** Only same-origin/relative paths, http(s) or data:image URLs may become an <img src>. */
function safeSrc(src: string | null | undefined): string | null {
  const v = (src ?? '').trim();
  if (!v) return null;
  if (/^(javascript|vbscript|data:(?!image\/))/i.test(v)) return null;
  return v;
}

/** Logo reveal: colour circles burst, the logo plate pops in with rings, brand name rises. */
export const logoMotion = defineMotion({
  id: 'motion.logo-reveal',
  nameFa: 'نمایش لوگو',
  descriptionFa: 'دایره‌های رنگی منفجر می‌شوند و لوگوی برند با موج‌های دایره‌ای ظاهر می‌شود؛ نام برند و شعار از پایین بالا می‌آیند. برای شروع یا پایان ویدیو.',
  tags: ['لوگو', 'برند', 'اینترو', 'اوترو', 'معرفی'],
  category: 'business',
  premium: true,
  defaultDuration: 4,
  params: [
    param.image('logo', 'تصویر لوگو', { helpFa: 'خالی = لوگوی کیت برند یا حرف اول نام' }),
    param.text('brandName', 'نام برند', 'فروشگاه نمونه', { maxLength: 40 }),
    param.text('tagline', 'شعار', 'کیفیت را تجربه کنید', { maxLength: 60 }),
    param.color('primaryColor', 'رنگ اصلی', '#7C3AED'),
    param.color('secondaryColor', 'رنگ دوم', '#22D3EE'),
    param.color('bgColor', 'رنگ پس‌زمینه', '#0B0B12'),
    param.color('textColor', 'رنگ متن', '#FFFFFF'),
    param.boolean('fullBackground', 'پس‌زمینهٔ کامل', true),
    param.font(),
  ],
  inOut: [1.4, 0.5],
  build: ({ scope, frame, p, h, u, ctx }) => {
    const { s, c } = scope;
    const primary = p.color('primaryColor');
    const secondary = p.color('secondaryColor');
    const text = p.color('textColor');
    const logoId = p.image('logo');
    const src = safeSrc(logoId ? ctx.resolveAsset(logoId) : ctx.brand?.logoUrl);
    const brand = p.text('brandName');
    const tagline = p.text('tagline');
    const plate = Math.min(frame.safeWidth * 0.5, 320 * u, frame.height * 0.3);
    const fs = h * 0.62;
    const name = linesToHtml(brand, { wordClass: c('wm'), ltrClass: c('ltr'), inner: (w) => `<span class="${c('w')}">${w}</span>` });
    const logoInner = src
      ? `<img class="${c('img')}" src="${escapeHtml(src)}" alt="">`
      : `<span class="${c('mono')}">${escapeHtml(firstLetter(brand) || '★')}</span>`;
    const html = `${p.boolean('fullBackground') ? `<div class="${c('bg')}"></div>` : ''}
<div class="${c('anchor')}"><div class="${c('stack')}">
<div class="${c('stage')}">
<i class="${c('burst')} ${c('b1')}"></i><i class="${c('burst')} ${c('b2')}"></i>
<i class="${c('wave')}"></i><i class="${c('wave')}"></i>
<div class="${c('plate')}">${logoInner}</div>
</div>
${brand ? `<div class="${c('name')}">${name.html}</div>` : ''}
${tagline ? `<div class="${c('tag')}">${escapeHtml(tagline)}</div>` : ''}
</div></div>`;
    const css = `${s('bg')}{position:absolute;inset:0;background:radial-gradient(circle at 50% 42%, ${withAlpha(primary, 0.35)}, ${p.color('bgColor')} 62%);opacity:0;}
${s('anchor')}{${anchorCss(frame, 'center')}}
${s('stack')}{display:flex;flex-direction:column;align-items:center;gap:${px(fs * 0.3)};max-width:100%;text-align:center;}
${s('stage')}{position:relative;width:${px(plate)};height:${px(plate)};margin-bottom:${px(fs * 0.35)};}
${s('burst')}{position:absolute;inset:0;border-radius:50%;}
${s('b1')}{background:${primary};}
${s('b2')}{background:${secondary};}
${s('wave')}{position:absolute;inset:0;border-radius:50%;border:${px(5 * u)} solid ${secondary};opacity:0;}
${s('plate')}{position:absolute;inset:0;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg, ${primary}, ${secondary});box-shadow:0 0 0 ${px(8 * u)} rgba(255, 255, 255, 0.95), 0 ${px(24 * u)} ${px(60 * u)} rgba(0, 0, 0, 0.45);}
${s('img')}{width:100%;height:100%;object-fit:cover;background:#ffffff;}
${s('mono')}{font-size:${px(plate * 0.5)};font-weight:900;line-height:1;color:${readableOn(primary)};}
${s('name')}{font-size:${px(fs)};font-weight:900;line-height:1.25;color:${text};}
${s('wm')}{display:inline-block;overflow:hidden;vertical-align:bottom;padding:0.14em 0.06em 0.3em;margin:-0.14em 0 -0.3em;}
${s('w')}{display:inline-block;}
${s('ltr')}{unicode-bidi:isolate;direction:ltr;}
${s('tag')}{font-size:${px(fs * 0.5)};font-weight:500;line-height:1.5;color:${withAlpha(text, 0.82)};opacity:0;}`;
    const script = `
var bg = q("bg"), b1 = q("b1"), b2 = q("b2"), waves = qa("wave"), plate = q("plate"), words = qa("w"), tag = q("tag"), stage = q("stage");
if (bg) tl.fromTo(bg, { opacity: 0 }, { opacity: 1, duration: dd(0, IN * 0.25) }, at(0));
tl.fromTo(b1, { scale: 0, opacity: 1 }, { scale: 1.15, duration: dd(0, IN * 0.3), ease: "power3.out" }, at(0));
tl.fromTo(b2, { scale: 0, opacity: 1 }, { scale: 1.05, duration: dd(IN * 0.1, IN * 0.3), ease: "power3.out" }, at(IN * 0.1));
tl.to(b1, { scale: 2.6, opacity: 0, duration: dd(IN * 0.35, IN * 0.45), ease: "power2.out" }, at(IN * 0.35));
tl.to(b2, { scale: 2.2, opacity: 0, duration: dd(IN * 0.4, IN * 0.45), ease: "power2.out" }, at(IN * 0.4));
tl.fromTo(plate, { scale: 0, rotation: -120 }, { scale: 1, rotation: 0, duration: dd(IN * 0.3, IN * 0.5), ease: "back.out(1.8)" }, at(IN * 0.3));
waves.forEach(function (w, i) {
  var r = IN * 0.55 + i * 0.18;
  tl.fromTo(w, { scale: 1, opacity: 0.9 }, { scale: 1.9, opacity: 0, duration: dd(r, 0.8), ease: "power2.out" }, at(r));
});
words.forEach(function (w, i) {
  var r = IN * 0.6 + i * 0.08;
  tl.fromTo(w, { yPercent: 115 }, { yPercent: 0, duration: dd(r, 0.6), ease: "power4.out" }, at(r));
});
if (tag) tl.fromTo(tag, { opacity: 0, yPercent: 40 }, { opacity: 1, yPercent: 0, duration: dd(IN * 0.85, 0.5), ease: "power3.out" }, at(IN * 0.85));
if (OUT_AT - T0 > IN + 0.3) tl.fromTo(stage, { y: 0 }, { y: -12, duration: OUT_AT - T0 - IN, ease: "sine.inOut" }, T0 + IN);
tl.to([stage, q("name"), tag].filter(Boolean), { opacity: 0, scale: 0.9, duration: OUT, ease: "power2.in" }, OUT_AT);
if (bg) tl.to(bg, { opacity: 0, duration: OUT }, OUT_AT);`;
    return { html, css, script };
  },
});
