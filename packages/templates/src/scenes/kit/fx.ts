/**
 * Reusable scene building blocks: animated word-by-word text, particle fields, glows, image and
 * logo slots. Each helper writes scoped HTML/CSS/JS through the SceneBuilder.
 */
import { escapeHtml } from '../../util';
import { alpha, lighten } from './color';
import { dotPattern, heart, sparkle, star } from './art';
import { cssUrl, type SceneBuilder } from './scene';

export type WordReveal = 'rise' | 'pop' | 'blur' | 'slide' | 'drop' | 'none';

export interface WordsOptions {
  /** Local start time (s). */
  at: number;
  reveal?: WordReveal;
  /** Seconds between words. */
  stagger?: number;
  duration?: number;
}

/**
 * Split text into word spans (Persian words are never split inside, so shaping is intact) and
 * animate them in. Newlines become `<br>`. Returns the inner HTML.
 */
export function words(b: SceneBuilder, text: string, name: string, opts: WordsOptions): string {
  const cls = b.c(`${name}-w`);
  const lines = text.split(/\n+/).filter((l) => l.trim());
  const html = lines
    .map((line) =>
      line
        .trim()
        .split(/\s+/)
        .map((w) => `<span class="${cls}">${escapeHtml(w)}</span>`)
        .join(' '),
    )
    .join('<br>');
  b.style(`.${cls}{display:inline-block;will-change:transform,opacity}`);
  const reveal = opts.reveal ?? 'rise';
  const stagger = opts.stagger ?? 0.08;
  const duration = opts.duration ?? 0.7;
  const target = `${name}-w`;
  switch (reveal) {
    case 'rise':
      b.fromTo(target, { opacity: 0, y: b.px(70) }, { opacity: 1, y: 0, duration, ease: 'back.out(1.7)', stagger }, opts.at);
      break;
    case 'pop':
      b.fromTo(target, { opacity: 0, scale: 0.3 }, { opacity: 1, scale: 1, duration, ease: 'back.out(2.4)', stagger }, opts.at);
      break;
    case 'blur':
      b.fromTo(target, { opacity: 0, y: b.px(24), filter: 'blur(16px)' }, { opacity: 1, y: 0, filter: 'blur(0px)', duration, ease: 'power3.out', stagger }, opts.at);
      break;
    case 'slide':
      b.fromTo(target, { opacity: 0, x: b.px(90) }, { opacity: 1, x: 0, duration, ease: 'power4.out', stagger }, opts.at);
      break;
    case 'drop':
      b.fromTo(target, { opacity: 0, y: -b.px(120), rotation: -8 }, { opacity: 1, y: 0, rotation: 0, duration, ease: 'bounce.out', stagger }, opts.at);
      break;
    case 'none':
      break;
  }
  return html;
}

export type ParticleShape = 'dot' | 'petal' | 'confetti' | 'sparkle' | 'star' | 'seed' | 'heart' | 'ring' | 'leaf';

export interface ParticleOptions {
  count: number;
  shapes: ParticleShape[];
  colors: string[];
  /** Size range in design units. */
  size: [number, number];
  /** Spawn area in % of the frame. */
  area?: { x: [number, number]; y: [number, number] };
  /** Displacement per 10 s, design units. */
  drift?: { x: [number, number]; y: [number, number] };
  /** Total rotation over the clip (deg), random sign. */
  spin?: [number, number];
  opacity?: [number, number];
  /** Twinkle (opacity loop) period range in seconds; omit for none. */
  twinkle?: [number, number];
  /** Local time the field fades in. */
  at?: number;
  /** Extra z-index. */
  z?: number;
  /** Blur some particles for depth of field. */
  depth?: boolean;
}

function particleShape(shape: ParticleShape, c: string): { css: string; html: string } {
  switch (shape) {
    case 'dot':
      return { css: `border-radius:50%;background:${c}`, html: '' };
    case 'ring':
      return { css: `border-radius:50%;border:3px solid ${c}`, html: '' };
    case 'petal':
      return { css: `border-radius:80% 0 80% 0;background:linear-gradient(135deg,${lighten(c, 0.25)},${c})`, html: '' };
    case 'leaf':
      return { css: `border-radius:0 80% 0 80%;background:linear-gradient(135deg,${lighten(c, 0.3)},${c})`, html: '' };
    case 'confetti':
      return { css: `border-radius:2px;background:${c};height:42%!important;margin-top:29%`, html: '' };
    case 'seed':
      return { css: `border-radius:50% 50% 46% 46%/60% 60% 40% 40%;background:radial-gradient(circle at 35% 30%,${lighten(c, 0.55)} 0 12%,${c} 45%,${alpha('#3a0010', 1)} 100%)`, html: '' };
    case 'sparkle':
      return { css: '', html: sparkle(c) };
    case 'star':
      return { css: '', html: star(c) };
    case 'heart':
      return { css: '', html: heart(c) };
  }
}

/** Deterministic floating particle field (petals, confetti, sparkles…). */
export function particles(b: SceneBuilder, name: string, o: ParticleOptions): string {
  const area = o.area ?? { x: [0, 100], y: [0, 100] };
  const drift = o.drift ?? { x: [-40, 40], y: [60, 160] };
  const [omin, omax] = o.opacity ?? [0.7, 1];
  const layer = b.c(`${name}-layer`);
  const p = b.c(name);
  const inner = b.c(`${name}-i`);
  const tenths = Math.min(b.D, 20) / 10;
  const items: string[] = [];
  const css: string[] = [
    `.${layer}{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:${o.z ?? 1}}`,
    `.${p}{position:absolute}`,
    `.${inner}{position:absolute;left:0;top:0;width:100%;height:100%}`,
  ];
  for (let i = 0; i < o.count; i++) {
    const shape = b.rng.pick(o.shapes);
    const color = b.rng.pick(o.colors);
    const size = b.rng.range(o.size[0], o.size[1]);
    const x = b.rng.range(area.x[0], area.x[1]);
    const y = b.rng.range(area.y[0], area.y[1]);
    const op = b.rng.range(omin, omax);
    const rot0 = b.rng.range(0, 360);
    const blur = o.depth && i % 5 === 0 ? `filter:blur(${b.u(size * 0.08)});` : '';
    const s = particleShape(shape, color);
    const id = `${name}-${i}`;
    items.push(`<div class="${p} ${b.c(id)}"><div class="${inner} ${b.c(`${id}-i`)}">${s.html}</div></div>`);
    css.push(
      `.${b.c(id)}{left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;width:${b.u(size)};height:${b.u(size)};opacity:${op.toFixed(2)};${blur}}`,
      s.css ? `.${b.c(`${id}-i`)}{${s.css}}` : '',
    );
    const dx = b.px(b.rng.range(drift.x[0], drift.x[1]) * tenths);
    const dy = b.px(b.rng.range(drift.y[0], drift.y[1]) * tenths);
    const spin = o.spin ? b.rng.range(o.spin[0], o.spin[1]) * b.rng.sign() : 0;
    b.drift(id, { x: 0, y: 0, rotation: Math.round(rot0) }, { x: dx, y: dy, rotation: Math.round(rot0 + spin) }, 0);
    if (o.twinkle) {
      const period = b.rng.range(o.twinkle[0], o.twinkle[1]);
      b.loop(`${id}-i`, { opacity: 0.15 }, b.rng.range(0, 1.2), period);
    }
  }
  b.style(css.filter(Boolean).join('\n'));
  b.fromTo(`${name}-layer`, { opacity: 0 }, { opacity: 1, duration: 0.8, ease: 'power1.out' }, o.at ?? 0);
  return `<div class="${layer}">${items.join('')}</div>`;
}

/** Soft radial glow blob. Position/size in design units relative to the frame centre. */
export function glow(b: SceneBuilder, name: string, color: string, x: number, y: number, size: number, strength = 0.55): string {
  b.style(
    `.${b.c(name)}{position:absolute;left:${b.u(x - size / 2)};top:${b.u(y - size / 2)};width:${b.u(size)};height:${b.u(size)};border-radius:50%;` +
      `background:radial-gradient(circle,${alpha(color, strength)} 0%,${alpha(color, 0)} 68%);pointer-events:none}`,
  );
  return `<div class="${b.c(name)}"></div>`;
}

/** Image slot: user image (contain) or fallback art. Wrapper sizing is up to the caller. */
export function imageOr(b: SceneBuilder, name: string, url: string, fallbackSvg: string, fit: 'contain' | 'cover' = 'contain'): string {
  if (url) {
    b.style(`.${b.c(name)}{background-image:${cssUrl(url)};background-size:${fit};background-position:center;background-repeat:no-repeat}`);
    return `<div class="${b.c(name)} ${b.c(`${name}-img`)}" role="img"></div>`;
  }
  return `<div class="${b.c(name)}">${fallbackSvg}</div>`;
}

/** Logo slot (empty string when there is neither a logo nor fallback text). */
export function logoOr(b: SceneBuilder, name: string, url: string, fallbackText: string, fg: string, bg: string): string {
  if (url) {
    b.style(`.${b.c(name)}{background-image:${cssUrl(url)};background-size:contain;background-position:center;background-repeat:no-repeat}`);
    return `<div class="${b.c(name)}" role="img"></div>`;
  }
  if (!fallbackText) return '';
  b.style(
    `.${b.c(name)}{display:flex;align-items:center;justify-content:center;border-radius:999px;background:${bg};color:${fg};` +
      `font-family:${b.fonts.heading};font-weight:800;text-align:center;line-height:1.2;padding:0 ${b.u(22)}}`,
  );
  return `<div class="${b.c(name)}">${escapeHtml(fallbackText)}</div>`;
}

/** Scoped absolutely positioned box CSS (design units). */
export function box(b: SceneBuilder, name: string, x: number, y: number, w: number, h: number, extra = ''): void {
  b.style(`.${b.c(name)}{position:absolute;left:${b.u(x)};top:${b.u(y)};width:${b.u(w)};height:${b.u(h)};${extra}}`);
}

/** Star-burst badge SVG (sticker) with `points` spikes, viewBox -100 -100 200 200. */
export function burstSvg(c: string, points = 18, inner = 0.84, ring?: string): string {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? 98 : 98 * inner;
    const a = (i * Math.PI) / points;
    pts.push(`${(Math.sin(a) * r).toFixed(1)},${(-Math.cos(a) * r).toFixed(1)}`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 200 200"><polygon points="${pts.join(' ')}" fill="${c}"/>${
    ring ? `<circle r="${(98 * inner - 8).toFixed(1)}" fill="none" stroke="${ring}" stroke-width="3" stroke-dasharray="6 6"/>` : ''
  }</svg>`;
}

export interface BadgeOptions {
  /** Centre + diameter, design units. */
  x: number;
  y: number;
  size: number;
  bg: string;
  fg: string;
  /** Big line (e.g. ۳۰٪) and small line (e.g. تخفیف). */
  big: string;
  small?: string;
  at: number;
  ring?: string;
  /** Slow spin of the burst. */
  spin?: boolean;
}

/** Rotating sticker badge with two lines of text. */
export function badge(b: SceneBuilder, name: string, o: BadgeOptions): string {
  const n = b.c(name);
  b.style(
    `.${n}{position:absolute;left:${b.u(o.x - o.size / 2)};top:${b.u(o.y - o.size / 2)};width:${b.u(o.size)};height:${b.u(o.size)};z-index:6}` +
      `.${n}-burst{position:absolute;left:0;top:0;width:100%;height:100%;filter:drop-shadow(0 ${b.u(10)} ${b.u(18)} rgba(0,0,0,.28))}` +
      `.${n}-txt{position:absolute;left:0;top:0;width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;color:${o.fg};font-family:${b.fonts.heading};line-height:1.05;text-align:center}` +
      `.${n}-big{font-weight:900;font-size:${b.u(o.size * (o.big.length > 4 ? 0.22 : 0.3))}}` +
      `.${n}-small{font-weight:700;font-size:${b.u(o.size * 0.13)};margin-top:${b.u(o.size * 0.02)}}`,
  );
  b.fromTo(name, { opacity: 0, scale: 0, rotation: -40 }, { opacity: 1, scale: 1, rotation: -8, duration: 0.8, ease: 'back.out(2.2)' }, o.at);
  if (o.spin !== false) b.drift(`${name}-burst`, { rotation: 0 }, { rotation: 40 }, o.at);
  b.loop(`${name}-txt`, { scale: 1.07 }, o.at + 0.9, 0.7);
  return `<div class="${n}"><div class="${n}-burst">${burstSvg(o.bg, 20, 0.86, o.ring)}</div><div class="${n}-txt"><div class="${n}-big">${escapeHtml(o.big)}</div>${
    o.small ? `<div class="${n}-small">${escapeHtml(o.small)}</div>` : ''
  }</div></div>`;
}

export interface CtaOptions {
  bg: string;
  fg: string;
  size: number;
  at: number;
  /** Add an arrow (pointing left = forward in RTL). */
  arrow?: boolean;
}

/** Call-to-action pill with a moving shine. Position it with the returned wrapper's class via CSS. */
export function cta(b: SceneBuilder, name: string, label: string, o: CtaOptions): string {
  const n = b.c(name);
  b.style(
    `.${n}{display:inline-flex;align-items:center;gap:${b.u(o.size * 0.4)};position:relative;overflow:hidden;background:${o.bg};color:${o.fg};border-radius:999px;` +
      `padding:${b.u(o.size * 0.42)} ${b.u(o.size * 1.1)};font-family:${b.fonts.heading};font-weight:800;font-size:${b.u(o.size)};line-height:1.2;` +
      `box-shadow:0 ${b.u(12)} ${b.u(30)} ${alpha(o.bg, 0.45)};white-space:nowrap}` +
      `.${n}-shine{position:absolute;top:-20%;left:-30%;width:22%;height:140%;background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,.55),rgba(255,255,255,0));transform:skewX(-20deg)}` +
      `.${n}-arrow{display:inline-block;width:${b.u(o.size * 0.9)};height:${b.u(o.size * 0.9)}}`,
  );
  b.fromTo(name, { opacity: 0, y: b.px(60), scale: 0.8 }, { opacity: 1, y: 0, scale: 1, duration: 0.7, ease: 'back.out(2)' }, o.at);
  // Shine sweep every 2.2 s until the clip end (finite repeats; the builder fits it to the clip).
  const shineAt = b.at(o.at + 0.8);
  const sweeps = Math.floor((b.end - shineAt + 1.1) / 2.2);
  if (sweeps >= 1) {
    b.fromToAbs(`${name}-shine`, { x: 0 }, { x: b.px(o.size * 14), duration: 1.1, ease: 'power2.inOut', repeat: sweeps - 1, repeatDelay: 1.1 }, shineAt);
  }
  if (o.arrow) b.loop(`${name}-arrow`, { x: -b.px(o.size * 0.25) }, o.at + 0.8, 0.45);
  const arrow = o.arrow
    ? `<span class="${n}-arrow"><svg viewBox="0 0 24 24"><path d="M15 5 L8 12 L15 19" stroke="${o.fg}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`
    : '';
  return `<div class="${n}"><span class="${n}-shine"></span><span>${escapeHtml(label)}</span>${arrow}</div>`;
}

/** Full-frame background layer with arbitrary CSS `background`. */
export function backdrop(b: SceneBuilder, name: string, background: string, extra = ''): string {
  b.style(`.${b.c(name)}{position:absolute;left:0;top:0;width:100%;height:100%;background:${background};${extra}}`);
  return `<div class="${b.c(name)}"></div>`;
}

/** Absolutely positioned flex column (text stack). */
export function stack(b: SceneBuilder, name: string, x: number, y: number, w: number, opts: { gap?: number; align?: 'center' | 'start' | 'end'; z?: number } = {}): void {
  const align = opts.align ?? 'center';
  b.style(
    `.${b.c(name)}{position:absolute;left:${b.u(x)};top:${b.u(y)};width:${b.u(w)};display:flex;flex-direction:column;align-items:${
      align === 'center' ? 'center' : align === 'start' ? 'flex-start' : 'flex-end'
    };gap:${b.u(opts.gap ?? 24)};text-align:${align === 'center' ? 'center' : align === 'start' ? 'right' : 'left'};z-index:${opts.z ?? 5}}`,
  );
}

/** Vertically centred absolutely positioned flex column within a box. */
export function centerStack(b: SceneBuilder, name: string, x: number, y: number, w: number, h: number, opts: { gap?: number; align?: 'center' | 'start'; z?: number } = {}): void {
  const align = opts.align ?? 'center';
  b.style(
    `.${b.c(name)}{position:absolute;left:${b.u(x)};top:${b.u(y)};width:${b.u(w)};height:${b.u(h)};display:flex;flex-direction:column;justify-content:center;align-items:${
      align === 'center' ? 'center' : 'flex-start'
    };gap:${b.u(opts.gap ?? 24)};text-align:${align === 'center' ? 'center' : 'right'};z-index:${opts.z ?? 5}}`,
  );
}

export interface BurstOptions {
  count: number;
  colors: string[];
  shapes?: ParticleShape[];
  /** Origin in design units. */
  x: number;
  y: number;
  /** Max travel distance, design units. */
  radius: number;
  size: [number, number];
  /** Absolute timeline time of the explosion. */
  atAbs: number;
  z?: number;
}

/** Confetti explosion from a point, then a slow gravity fall until the clip end. */
export function burst(b: SceneBuilder, name: string, o: BurstOptions): string {
  const layer = b.c(`${name}-layer`);
  const css: string[] = [`.${layer}{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:${o.z ?? 8}}`];
  const items: string[] = [];
  const fallFor = Math.max(0.2, b.end - (o.atAbs + 0.9));
  for (let i = 0; i < o.count; i++) {
    const id = `${name}-${i}`;
    const size = b.rng.range(o.size[0], o.size[1]);
    const shape = b.rng.pick<ParticleShape>(o.shapes ?? ['confetti', 'confetti', 'dot', 'sparkle']);
    const s = particleShape(shape, b.rng.pick(o.colors));
    const ang = b.rng.range(0, Math.PI * 2);
    const dist = b.rng.range(o.radius * 0.35, o.radius);
    const dx = Math.cos(ang) * dist;
    const dy = Math.sin(ang) * dist * 0.85 - o.radius * 0.15;
    css.push(`.${b.c(id)}{position:absolute;left:${b.u(o.x - size / 2)};top:${b.u(o.y - size / 2)};width:${b.u(size)};height:${b.u(size)}}`);
    if (s.css) css.push(`.${b.c(`${id}-i`)}{position:absolute;left:0;top:0;width:100%;height:100%;${s.css}}`);
    items.push(`<div class="${b.c(id)}"><div class="${b.c(`${id}-i`)}">${s.html}</div></div>`);
    const rot = Math.round(b.rng.range(-360, 360));
    const fall = (b.rng.range(120, 380) * Math.min(fallFor, 6)) / 3;
    b.fromToAbs(id, { x: 0, y: 0, scale: 0, opacity: 0, rotation: 0 }, { x: b.px(dx), y: b.px(dy), scale: 1, opacity: 1, rotation: rot, duration: 0.9, ease: 'power3.out' }, o.atAbs);
    b.toAbs(id, { y: b.px(dy + fall), rotation: rot + Math.round(b.rng.range(-200, 200)), opacity: 0.25, duration: Math.round(fallFor * 1000) / 1000, ease: 'power1.in' }, o.atAbs + 0.9);
  }
  b.style(css.join('\n'));
  return `<div class="${layer}">${items.join('')}</div>`;
}

/** Oversized dotted-grid layer (oversized so it can drift without showing edges). */
export function dotPatternLayer(b: SceneBuilder, name: string, c: string, opacity: number, size: number): string {
  b.style(
    `.${b.c(name)}{position:absolute;left:-10%;top:-10%;width:120%;height:120%;background-image:${dotPattern(c, opacity, size)};background-size:${b.u(size)} ${b.u(size)}}`,
  );
  return `<div class="${b.c(name)}"></div>`;
}

export interface PriceOptions {
  oldPrice: string;
  newPrice: string;
  unit: string;
  /** New-price font size, design units. */
  size: number;
  oldColor: string;
  strike: string;
  newColor: string;
  at: number;
  align?: 'center' | 'start';
}

/** Old price with an animated strike-through, then the new price popping in. */
export function priceBlock(b: SceneBuilder, name: string, o: PriceOptions): string {
  const n = b.c(name);
  b.style(
    `.${n}{display:flex;flex-direction:column;align-items:${o.align === 'start' ? 'flex-start' : 'center'};gap:${b.u(o.size * 0.08)};font-family:${b.fonts.heading};line-height:1.1}` +
      `.${n}-old{position:relative;display:inline-block;font-size:${b.u(o.size * 0.42)};font-weight:700;color:${o.oldColor};padding:0 ${b.u(8)}}` +
      `.${n}-strike{position:absolute;left:-4%;top:50%;width:108%;height:${b.u(Math.max(4, o.size * 0.05))};margin-top:-${b.u(Math.max(2, o.size * 0.025))};background:${o.strike};border-radius:99px;transform-origin:100% 50%}` +
      `.${n}-new{display:inline-flex;align-items:baseline;gap:${b.u(o.size * 0.12)};font-size:${b.u(o.size)};font-weight:900;color:${o.newColor}}` +
      `.${n}-unit{font-size:${b.u(o.size * 0.34)};font-weight:700}`,
  );
  const unit = o.unit ? `<span class="${n}-unit">${escapeHtml(o.unit)}</span>` : '';
  if (o.oldPrice) {
    b.fromTo(`${name}-old`, { opacity: 0, y: b.px(20) }, { opacity: 1, y: 0, duration: 0.5, ease: 'power2.out' }, o.at);
    b.fromTo(`${name}-strike`, { scaleX: 0 }, { scaleX: 1, duration: 0.45, ease: 'power3.inOut' }, o.at + 0.5);
  }
  b.fromTo(`${name}-new`, { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.7, ease: 'back.out(2.4)' }, o.at + (o.oldPrice ? 0.95 : 0));
  return `<div class="${n}">${
    o.oldPrice ? `<span class="${n}-old">${escapeHtml(o.oldPrice)} ${unit ? escapeHtml(o.unit) : ''}<span class="${n}-strike"></span></span>` : ''
  }<span class="${n}-new">${escapeHtml(o.newPrice)}${unit}</span></div>`;
}
