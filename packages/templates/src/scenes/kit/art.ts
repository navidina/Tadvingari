/**
 * Vector art used by scene templates. Everything is inline SVG (no external images or fonts).
 * Functions that use gradients take a `uid` so several instances can share one document without
 * gradient-id collisions. Item functions draw with their base at y=0 (growing upward) so they can
 * be placed with `translate(x, y)` on a table/ground line.
 */
import { darken, lighten, mix } from './color';

const svgOpen = (viewBox: string, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"${extra.includes('preserveAspectRatio') ? '' : ' preserveAspectRatio="xMidYMid meet"'}${extra}>`;

/** Wrap inner markup in an SVG with the given viewBox. */
export function svg(viewBox: string, inner: string, extra = ''): string {
  return `${svgOpen(viewBox, extra)}${inner}</svg>`;
}

const lin = (id: string, stops: [string, string][], x2 = '0', y2 = '1') =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops
    .map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`)
    .join('')}</linearGradient>`;

const rad = (id: string, stops: [string, string, number?][]) =>
  `<radialGradient id="${id}" cx="50%" cy="40%" r="65%">${stops
    .map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`)
    .join('')}</radialGradient>`;

// ------------------------------------------------------------------ flowers

/** Five-petal blossom centred on (cx, cy). */
export function blossom(cx: number, cy: number, r: number, petal: string, centre = '#f6c445', rot = 0): string {
  const petals = [0, 72, 144, 216, 288]
    .map(
      (a) =>
        `<ellipse cx="0" cy="${-r * 0.55}" rx="${r * 0.42}" ry="${r * 0.58}" fill="${petal}" transform="rotate(${a})"/>`,
    )
    .join('');
  const dots = [0, 60, 120, 180, 240, 300]
    .map((a) => {
      const rr = r * 0.26;
      const x = Math.round(Math.sin((a * Math.PI) / 180) * rr * 100) / 100;
      const y = Math.round(-Math.cos((a * Math.PI) / 180) * rr * 100) / 100;
      return `<circle cx="${x}" cy="${y}" r="${r * 0.06}" fill="${darken(centre, 0.25)}"/>`;
    })
    .join('');
  return `<g transform="translate(${cx} ${cy}) rotate(${rot})">${petals}<circle r="${r * 0.2}" fill="${centre}"/>${dots}</g>`;
}

/** Cherry/almond blossom branch, viewBox 0 0 600 420; grows from the right edge (RTL friendly). */
export function blossomBranch(uid: string, petal = '#f9b6c8', bark = '#6b4a3a'): string {
  const p2 = lighten(petal, 0.35);
  const flowers: [number, number, number, number][] = [
    [470, 150, 34, 10],
    [395, 205, 28, 40],
    [330, 120, 30, 5],
    [255, 190, 26, 60],
    [190, 110, 32, 25],
    [120, 170, 24, 80],
    [70, 95, 22, 15],
    [430, 80, 22, 50],
    [300, 260, 20, 30],
  ];
  return svg(
    '0 0 600 420',
    `<defs>${lin(`${uid}-bark`, [
      ['0', lighten(bark, 0.15)],
      ['1', darken(bark, 0.2)],
    ])}</defs>
<path d="M600 210 C520 200 470 170 420 175 C360 182 320 150 270 160 C220 170 180 140 120 145 C90 148 60 120 30 110" stroke="url(#${uid}-bark)" stroke-width="16" fill="none" stroke-linecap="round"/>
<path d="M430 176 C440 140 430 110 445 80" stroke="${bark}" stroke-width="8" fill="none" stroke-linecap="round"/>
<path d="M330 158 C330 140 335 130 330 118" stroke="${bark}" stroke-width="7" fill="none" stroke-linecap="round"/>
<path d="M270 162 C285 200 295 230 300 258" stroke="${bark}" stroke-width="7" fill="none" stroke-linecap="round"/>
<path d="M190 146 C190 130 192 120 190 110" stroke="${bark}" stroke-width="6" fill="none" stroke-linecap="round"/>
<path d="M140 146 C130 160 125 165 120 170" stroke="${bark}" stroke-width="6" fill="none" stroke-linecap="round"/>
<g fill="#7cc46a"><ellipse cx="505" cy="190" rx="22" ry="9" transform="rotate(-25 505 190)"/><ellipse cx="360" cy="168" rx="18" ry="8" transform="rotate(20 360 168)"/><ellipse cx="225" cy="160" rx="18" ry="7" transform="rotate(-15 225 160)"/></g>
${flowers.map(([x, y, r, a], i) => blossom(x, y, r, i % 3 === 1 ? p2 : petal, '#f5c04a', a)).join('')}
<g fill="${darken(petal, 0.08)}"><circle cx="545" cy="198" r="9"/><circle cx="160" cy="125" r="8"/><circle cx="40" cy="108" r="7"/></g>`,
  );
}

// ------------------------------------------------------------------ haft-sin

export interface HaftsinColors {
  cloth: string;
  clothAccent: string;
  gold: string;
}

/** Sabzeh (wheatgrass) in a dish with a red ribbon. Base at y=0, ~170 tall, centred on x=0. */
export function sabzeh(): string {
  const blades: string[] = [];
  for (let i = 0; i < 26; i++) {
    const x = -62 + i * 5;
    const h = 95 + ((i * 37) % 45);
    const lean = ((i * 13) % 17) - 8;
    const shade = i % 3 === 0 ? '#3f9d3a' : i % 3 === 1 ? '#5cbf4a' : '#79d158';
    blades.push(`<path d="M${x} -34 Q${x + lean * 0.4} ${-34 - h * 0.6} ${x + lean} ${-34 - h}" stroke="${shade}" stroke-width="5" fill="none" stroke-linecap="round"/>`);
  }
  return `<ellipse cx="0" cy="-8" rx="84" ry="16" fill="#e9dcc4"/><path d="M-84 -8 Q-80 -40 -70 -40 L70 -40 Q80 -40 84 -8 Z" fill="#d8c7a6"/>${blades.join('')}
<path d="M-74 -46 L74 -46 L74 -30 L-74 -30 Z" fill="#d7263d"/><path d="M0 -38 l-26 -16 l2 30 Z M0 -38 l26 -16 l-2 30 Z" fill="#b51d32"/><circle cx="0" cy="-38" r="7" fill="#e83b50"/>`;
}

/** Red apple (sib). Base at y=0, ~110 tall. */
export function apple(uid: string, c = '#e0313f'): string {
  return `<defs>${rad(`${uid}-apple`, [
    ['0', lighten(c, 0.35)],
    ['0.6', c],
    ['1', darken(c, 0.35)],
  ])}</defs>
<path d="M0 -84 C-20 -100 -60 -96 -60 -52 C-60 -14 -30 0 -14 -4 C-6 -6 6 -6 14 -4 C30 0 60 -14 60 -52 C60 -96 20 -100 0 -84 Z" fill="url(#${uid}-apple)"/>
<path d="M0 -84 C2 -96 6 -104 12 -110" stroke="#6b4a2a" stroke-width="5" fill="none" stroke-linecap="round"/>
<path d="M10 -100 C22 -116 44 -112 48 -104 C36 -96 22 -94 10 -100 Z" fill="#5cb85c"/>
<ellipse cx="-30" cy="-64" rx="8" ry="14" fill="#fff" opacity=".35" transform="rotate(25 -30 -64)"/>`;
}

/** Goldfish bowl. Base at y=0, ~150 tall. */
export function goldfishBowl(uid: string): string {
  return `<defs>${rad(`${uid}-water`, [
    ['0', '#e8fbff', 0.9],
    ['1', '#7fd1e6', 0.85],
  ])}</defs>
<ellipse cx="0" cy="-4" rx="54" ry="8" fill="#000" opacity=".12"/>
<path d="M-46 -140 Q-90 -110 -84 -62 Q-78 -6 0 -4 Q78 -6 84 -62 Q90 -110 46 -140 Z" fill="url(#${uid}-water)" stroke="#bfeaf5" stroke-width="4"/>
<ellipse cx="0" cy="-140" rx="46" ry="9" fill="#d9f6ff" stroke="#bfeaf5" stroke-width="4"/>
<path d="M-82 -88 Q0 -76 82 -88" stroke="#ffffff" stroke-width="3" fill="none" opacity=".7"/>
<g transform="translate(8 -52)"><path d="M-26 0 C-14 -18 14 -18 22 0 C14 16 -14 16 -26 0 Z" fill="#ff7a1a"/><path d="M20 0 L42 -16 Q36 0 42 16 Z" fill="#ff9a3c"/><path d="M-4 -12 Q2 -26 10 -12 Z" fill="#ff9a3c"/><circle cx="-14" cy="-3" r="3.5" fill="#1b1b1b"/></g>
<g transform="translate(-30 -96) scale(.7)"><path d="M-26 0 C-14 -18 14 -18 22 0 C14 16 -14 16 -26 0 Z" fill="#ffb020"/><path d="M20 0 L42 -16 Q36 0 42 16 Z" fill="#ffc861"/><circle cx="-14" cy="-3" r="3.5" fill="#1b1b1b"/></g>
<circle cx="-40" cy="-70" r="4" fill="#fff" opacity=".8"/><circle cx="-34" cy="-86" r="3" fill="#fff" opacity=".7"/><path d="M-60 -118 Q-72 -96 -66 -74" stroke="#fff" stroke-width="5" fill="none" opacity=".6" stroke-linecap="round"/>`;
}

/** Painted eggs in a small dish. Base at y=0, ~100 tall. */
export function eggs(): string {
  const egg = (x: number, y: number, rot: number, c1: string, c2: string, i: number) =>
    `<g transform="translate(${x} ${y}) rotate(${rot})"><ellipse rx="22" ry="30" fill="${c1}"/>${
      i % 2 === 0
        ? `<path d="M-21 -4 l7 -7 l7 7 l7 -7 l7 7 l7 -7 l7 7" stroke="${c2}" stroke-width="4" fill="none"/>`
        : `<circle cx="-8" cy="-10" r="5" fill="${c2}"/><circle cx="8" cy="0" r="5" fill="${c2}"/><circle cx="-6" cy="12" r="5" fill="${c2}"/>`
    }<path d="M-18 10 Q0 18 18 10" stroke="${c2}" stroke-width="3" fill="none"/></g>`;
  return `<ellipse cx="0" cy="-10" rx="76" ry="14" fill="#f3e6cc"/>
${egg(-38, -42, -12, '#f25c8a', '#ffd23f', 0)}${egg(38, -42, 14, '#3fb6e8', '#ffffff', 1)}${egg(0, -58, 0, '#ffd23f', '#e8425f', 2)}
<path d="M-76 -10 Q-70 -24 -54 -26 L54 -26 Q70 -24 76 -10 Q0 8 -76 -10 Z" fill="#e4cfa3"/>`;
}

/** Stack of gold coins (sekkeh). Base at y=0. */
export function coins(gold = '#f2b632'): string {
  const coin = (x: number, y: number) =>
    `<ellipse cx="${x}" cy="${y}" rx="30" ry="10" fill="${darken(gold, 0.2)}"/><ellipse cx="${x}" cy="${y - 5}" rx="30" ry="10" fill="${gold}"/><ellipse cx="${x}" cy="${y - 5}" rx="20" ry="6" fill="none" stroke="${lighten(gold, 0.35)}" stroke-width="2"/>`;
  return [0, 1, 2, 3].map((i) => coin(-18, -10 - i * 9)).join('') + [0, 1].map((i) => coin(26, -8 - i * 9)).join('');
}

/** Hyacinth (sonbol) in a pot. Base at y=0, ~190 tall. */
export function hyacinth(petal = '#8e6bd8'): string {
  const bells: string[] = [];
  for (let row = 0; row < 7; row++) {
    const y = -88 - row * 14;
    const n = row < 5 ? 3 : 2;
    for (let j = 0; j < n; j++) {
      const x = (j - (n - 1) / 2) * 17 + (row % 2) * 4;
      const c = row % 2 === 0 ? petal : lighten(petal, 0.22);
      bells.push(`<circle cx="${x}" cy="${y}" r="10" fill="${c}"/><circle cx="${x}" cy="${y}" r="3" fill="${lighten(petal, 0.6)}"/>`);
    }
  }
  return `<path d="M-40 -46 L40 -46 L32 0 L-32 0 Z" fill="#c96f4a"/><rect x="-46" y="-56" width="92" height="14" rx="5" fill="#dd8a62"/>
<path d="M0 -56 L0 -88" stroke="#3f9d3a" stroke-width="8"/>
<path d="M-4 -56 Q-40 -90 -30 -130 Q-14 -96 -4 -60 Z M4 -56 Q40 -90 32 -128 Q14 -96 4 -60 Z" fill="#4fae45"/>
${bells.join('')}`;
}

/** Vinegar (serkeh) bottle. Base at y=0, ~130 tall. */
export function vinegar(uid: string): string {
  return `<defs>${lin(
    `${uid}-vin`,
    [
      ['0', '#a3243b'],
      ['1', '#5e1020'],
    ],
    '1',
    '0',
  )}</defs>
<path d="M-12 -128 L12 -128 L12 -96 Q36 -84 36 -60 L36 -6 Q36 0 30 0 L-30 0 Q-36 0 -36 -6 L-36 -60 Q-36 -84 -12 -96 Z" fill="url(#${uid}-vin)" opacity=".92"/>
<rect x="-14" y="-140" width="28" height="14" rx="4" fill="#c9a35a"/>
<rect x="-30" y="-58" width="60" height="30" rx="6" fill="#f4e7c8"/><path d="M-18 -43 L18 -43" stroke="#a3243b" stroke-width="4"/>
<path d="M-24 -90 Q-30 -60 -28 -14" stroke="#fff" stroke-width="5" opacity=".3" fill="none" stroke-linecap="round"/>`;
}

/** Samanu bowl with pistachio sprinkles. Base at y=0. */
export function samanu(): string {
  return `<ellipse cx="0" cy="-58" rx="62" ry="14" fill="#7a3f1d"/><ellipse cx="0" cy="-60" rx="54" ry="10" fill="#8f4c22"/>
<path d="M-64 -58 Q-60 0 0 0 Q60 0 64 -58 Z" fill="#2c7da0"/><path d="M-60 -42 Q0 -28 60 -42" stroke="#f2c14e" stroke-width="5" fill="none"/>
<path d="M-50 -22 Q0 -10 50 -22" stroke="#fff" stroke-width="3" fill="none" opacity=".6"/>
<g fill="#8bc34a"><circle cx="-18" cy="-62" r="3"/><circle cx="6" cy="-58" r="3"/><circle cx="22" cy="-63" r="3"/><circle cx="-4" cy="-64" r="2.5"/></g>`;
}

/** Candle with flame. Base at y=0. `h` is the wax height. */
export function candle(uid: string, wax = '#fbeed2', h = 120, flameClass = ''): string {
  return `<defs>${rad(`${uid}-flame`, [
    ['0', '#fffbe0'],
    ['0.45', '#ffd166'],
    ['1', '#ff7b25'],
  ])}${rad(`${uid}-glow`, [
    ['0', '#ffd166', 0.55],
    ['1', '#ffd166', 0],
  ])}</defs>
<circle cx="0" cy="${-h - 30}" r="70" fill="url(#${uid}-glow)"/>
<rect x="-18" y="${-h}" width="36" height="${h}" rx="6" fill="${wax}"/><rect x="-18" y="${-h}" width="10" height="${h}" rx="5" fill="#fff" opacity=".35"/>
<path d="M-18 ${-h + 10} Q-8 ${-h + 24} 0 ${-h + 8} Q10 ${-h + 30} 18 ${-h + 10} L18 ${-h + 4} L-18 ${-h + 4} Z" fill="${darken(wax, 0.06)}"/>
<path d="M0 ${-h} L0 ${-h - 10}" stroke="#3b2a1a" stroke-width="3"/>
<g${flameClass ? ` class="${flameClass}"` : ''}><path d="M0 ${-h - 52} C14 ${-h - 30} 14 ${-h - 12} 0 ${-h - 8} C-14 ${-h - 12} -14 ${-h - 30} 0 ${-h - 52} Z" fill="url(#${uid}-flame)"/></g>`;
}

/** Oval mirror with gold frame. Base at y=0. */
export function mirror(gold = '#d9a93f'): string {
  return `<rect x="-8" y="-24" width="16" height="24" fill="${darken(gold, 0.2)}"/><ellipse cx="0" cy="-118" rx="66" ry="96" fill="${gold}"/>
<ellipse cx="0" cy="-118" rx="54" ry="84" fill="#dff3f7"/><path d="M-30 -170 Q-44 -120 -28 -70" stroke="#fff" stroke-width="10" fill="none" opacity=".7" stroke-linecap="round"/>
<g fill="${lighten(gold, 0.3)}"><circle cx="0" cy="-212" r="8"/><circle cx="0" cy="-24" r="6"/><circle cx="-64" cy="-118" r="6"/><circle cx="64" cy="-118" r="6"/></g>`;
}

/** Termeh-style table cloth band (viewBox width 1000). */
export function termeh(y: number, height: number, c: HaftsinColors): string {
  const motifs: string[] = [];
  for (let x = 30; x < 1000; x += 62) {
    motifs.push(
      `<path d="M${x} ${y + height * 0.55} c-10 -14 -10 -30 0 -38 c10 8 10 24 0 38 Z" fill="${c.gold}" opacity=".9"/><circle cx="${x}" cy="${y + height * 0.62}" r="3" fill="${c.clothAccent}"/>`,
    );
  }
  return `<rect x="0" y="${y}" width="1000" height="${height}" rx="18" fill="${c.cloth}"/>
<rect x="0" y="${y + 8}" width="1000" height="6" fill="${c.gold}" opacity=".85"/><rect x="0" y="${y + height - 14}" width="1000" height="6" fill="${c.gold}" opacity=".85"/>
${motifs.join('')}
<path d="M0 ${y + height} ${Array.from({ length: 40 }, (_, i) => `L${i * 25 + 12} ${y + height + 14} L${i * 25 + 25} ${y + height}`).join(' ')}" fill="${c.clothAccent}"/>`;
}

/**
 * Full haft-sin table, viewBox 0 0 1000 420. Each item is a `<g class="{itemClass}">` so it
 * can be staggered in by GSAP (transform-origin bottom centre).
 */
export function haftsinTable(uid: string, itemClass: string, c: HaftsinColors): string {
  const items: [number, number, string][] = [
    [500, 250, mirror(c.gold)],
    [410, 250, candle(`${uid}-c1`, '#fff3d6', 90)],
    [590, 250, candle(`${uid}-c2`, '#fff3d6', 90)],
    [95, 318, hyacinth()],
    [235, 322, sabzeh()],
    [390, 330, apple(`${uid}-ap`)],
    [520, 340, goldfishBowl(`${uid}-fb`)],
    [665, 330, eggs()],
    [790, 322, samanu()],
    [905, 318, vinegar(`${uid}-vn`)],
    [330, 352, coins(c.gold)],
  ];
  return svg(
    '0 0 1000 420',
    `${termeh(300, 80, c)}${items
      .map(([x, y, art]) => `<g transform="translate(${x} ${y})"><g class="${itemClass}">${art}</g></g>`)
      .join('')}`,
  );
}

// ------------------------------------------------------------------ yalda

/** Pomegranate: whole fruit, viewBox -100 -110 200 210, centred. */
export function pomegranate(uid: string, c = '#c8102e'): string {
  return svg(
    '-100 -110 200 210',
    `<defs>${rad(`${uid}-pom`, [
      ['0', lighten(c, 0.3)],
      ['0.65', c],
      ['1', darken(c, 0.45)],
    ])}</defs>
<path d="M-22 -82 L-30 -104 L-12 -94 L0 -110 L12 -94 L30 -104 L22 -82 Z" fill="${darken(c, 0.25)}"/>
<circle cx="0" cy="0" r="88" fill="url(#${uid}-pom)"/>
<ellipse cx="-36" cy="-36" rx="16" ry="26" fill="#fff" opacity=".22" transform="rotate(35 -36 -36)"/>
<path d="M-24 -84 Q0 -74 24 -84" stroke="${darken(c, 0.4)}" stroke-width="4" fill="none"/>`,
  );
}

/** Half pomegranate showing seeds, viewBox -100 -100 200 200. */
export function pomegranateHalf(c = '#c8102e'): string {
  const seeds: string[] = [];
  for (let r = 0; r < 5; r++) {
    for (let i = 0; i < 6 + r * 4; i++) {
      const a = (i / (6 + r * 4)) * Math.PI * 2 + r * 0.4;
      const rr = 12 + r * 13;
      const x = Math.round(Math.cos(a) * rr * 10) / 10;
      const y = Math.round(Math.sin(a) * rr * 0.92 * 10) / 10;
      seeds.push(`<ellipse cx="${x}" cy="${y}" rx="6.5" ry="8" fill="${r % 2 ? '#e3173e' : '#b30f2e'}" transform="rotate(${Math.round((a * 180) / Math.PI)} ${x} ${y})"/><circle cx="${x - 2}" cy="${y - 2}" r="1.8" fill="#fff" opacity=".7"/>`);
    }
  }
  return svg(
    '-100 -100 200 200',
    `<circle r="90" fill="${darken(c, 0.25)}"/><circle r="80" fill="#f6d7c3"/><circle r="74" fill="#f0c9b0"/>${seeds.join('')}
<path d="M-74 0 L74 0 M0 -70 L0 70" stroke="#f6e1d1" stroke-width="4" opacity=".8"/>`,
  );
}

/** Watermelon slice (flat edge up), viewBox -120 -10 240 100. */
export function watermelon(): string {
  const seeds = [-62, -34, -6, 22, 50]
    .map((x, i) => {
      const y = 16 + (i % 2) * 16;
      return `<ellipse cx="${x}" cy="${y}" rx="4" ry="7" fill="#2b1b17" transform="rotate(${Math.round(-x / 3)} ${x} ${y})"/>`;
    })
    .join('');
  return svg(
    '-120 -10 240 100',
    `<path d="M-112 0 A112 80 0 0 0 112 0 Z" fill="#2e8b3a"/><path d="M-102 0 A102 70 0 0 0 102 0 Z" fill="#c9f2b0"/><path d="M-94 0 A94 63 0 0 0 94 0 Z" fill="#ef3e55"/>${seeds}`,
  );
}

/** Divan of Hafez (closed book with gold ornament), viewBox -110 -80 220 160. */
export function hafezBook(cover = '#5b1a2e', gold = '#e0b04f'): string {
  return svg(
    '-110 -80 220 160',
    `<rect x="-100" y="-56" width="200" height="120" rx="10" fill="#f4e8d0"/><rect x="-104" y="-68" width="208" height="118" rx="10" fill="${cover}"/>
<rect x="-92" y="-58" width="184" height="98" rx="6" fill="none" stroke="${gold}" stroke-width="3"/>
<path d="M0 -40 L18 -9 L0 22 L-18 -9 Z" fill="${gold}"/><path d="M0 -28 L10 -9 L0 10 L-10 -9 Z" fill="${cover}"/>
<g fill="${gold}"><circle cx="-80" cy="-46" r="4"/><circle cx="80" cy="-46" r="4"/><circle cx="-80" cy="28" r="4"/><circle cx="80" cy="28" r="4"/></g>`,
  );
}

// ------------------------------------------------------------------ shopping

/** Shopping bag, viewBox -100 -130 200 230. */
export function shoppingBag(uid: string, c = '#ffd400', handle = '#111'): string {
  return svg(
    '-100 -130 200 230',
    `<defs>${lin(`${uid}-bag`, [
      ['0', lighten(c, 0.12)],
      ['1', darken(c, 0.12)],
    ])}</defs>
<path d="M-44 -60 C-44 -130 44 -130 44 -60" stroke="${handle}" stroke-width="12" fill="none" stroke-linecap="round"/>
<path d="M-80 -70 L80 -70 L92 96 L-92 96 Z" fill="url(#${uid}-bag)"/>
<path d="M-80 -70 L-60 -70 L-66 96 L-92 96 Z" fill="#000" opacity=".1"/>
<circle cx="-44" cy="-46" r="8" fill="${handle}"/><circle cx="44" cy="-46" r="8" fill="${handle}"/>`,
  );
}

/** Price tag with string hole, viewBox -110 -60 220 120 (pointing right). */
export function priceTag(c: string): string {
  return svg(
    '-110 -60 220 120',
    `<path d="M-100 -50 L60 -50 L104 0 L60 50 L-100 50 Q-108 50 -108 42 L-108 -42 Q-108 -50 -100 -50 Z" fill="${c}"/><circle cx="66" cy="0" r="10" fill="#fff"/>`,
  );
}

/** Lightning bolt, viewBox 0 0 100 160. */
export function bolt(c: string): string {
  return svg('0 0 100 160', `<path d="M62 0 L8 92 L46 92 L32 160 L92 56 L54 56 Z" fill="${c}"/>`);
}

/** Gift box body (no lid), viewBox -110 -10 220 170. */
export function giftBox(uid: string, c: string, ribbon: string): string {
  return svg(
    '-110 -10 220 170',
    `<defs>${lin(`${uid}-box`, [
      ['0', lighten(c, 0.1)],
      ['1', darken(c, 0.18)],
    ])}</defs>
<rect x="-96" y="0" width="192" height="156" rx="10" fill="url(#${uid}-box)"/><rect x="-96" y="0" width="192" height="18" fill="#000" opacity=".12"/>
<rect x="-14" y="0" width="28" height="156" fill="${ribbon}"/>`,
  );
}

/** Gift box lid with bow, viewBox -120 -90 240 130. */
export function giftLid(uid: string, c: string, ribbon: string): string {
  return svg(
    '-120 -90 240 130',
    `<defs>${lin(`${uid}-lid`, [
      ['0', lighten(c, 0.18)],
      ['1', darken(c, 0.05)],
    ])}</defs>
<path d="M0 -6 C-30 -70 -92 -66 -70 -24 C-60 -6 -24 -4 0 -6 Z" fill="${ribbon}"/><path d="M0 -6 C30 -70 92 -66 70 -24 C60 -6 24 -4 0 -6 Z" fill="${darken(ribbon, 0.12)}"/>
<rect x="-108" y="-6" width="216" height="40" rx="8" fill="url(#${uid}-lid)"/><rect x="-16" y="-6" width="32" height="40" fill="${ribbon}"/><circle cx="0" cy="-8" r="14" fill="${lighten(ribbon, 0.15)}"/>`,
  );
}

/** Placeholder "product": elegant cosmetic bottle, viewBox -80 -170 160 340. */
export function productBottle(uid: string, c: string, cap = '#1d1d24'): string {
  return svg(
    '-80 -170 160 340',
    `<defs>${lin(
      `${uid}-btl`,
      [
        ['0', darken(c, 0.18)],
        ['0.45', lighten(c, 0.25)],
        ['1', darken(c, 0.3)],
      ],
      '1',
      '0',
    )}</defs>
<ellipse cx="0" cy="160" rx="70" ry="10" fill="#000" opacity=".18"/>
<rect x="-26" y="-166" width="52" height="70" rx="10" fill="${cap}"/><rect x="-18" y="-160" width="8" height="58" rx="4" fill="#fff" opacity=".18"/>
<rect x="-18" y="-100" width="36" height="20" fill="${darken(c, 0.35)}"/>
<path d="M-62 -60 Q-62 -82 -40 -82 L40 -82 Q62 -82 62 -60 L62 140 Q62 158 44 158 L-44 158 Q-62 158 -62 140 Z" fill="url(#${uid}-btl)"/>
<rect x="-40" y="10" width="80" height="70" rx="8" fill="#fff" opacity=".85"/><rect x="-26" y="30" width="52" height="7" rx="3" fill="${darken(c, 0.3)}"/><rect x="-18" y="48" width="36" height="5" rx="2" fill="${darken(c, 0.1)}"/>
<path d="M-46 -60 L-46 130" stroke="#fff" stroke-width="8" opacity=".35" stroke-linecap="round"/>`,
  );
}

// ------------------------------------------------------------------ school

/** Pencil lying diagonally, viewBox 0 0 400 80. */
export function pencil(body = '#ffc61a'): string {
  return svg(
    '0 0 400 80',
    `<path d="M40 16 L330 16 L330 64 L40 64 Z" fill="${body}"/><path d="M40 16 L330 16 L330 32 L40 32 Z" fill="${lighten(body, 0.3)}"/><path d="M40 48 L330 48 L330 64 L40 64 Z" fill="${darken(body, 0.12)}"/>
<path d="M330 16 L390 40 L330 64 Z" fill="#f3d3a4"/><path d="M372 33 L390 40 L372 47 Z" fill="#333"/>
<rect x="12" y="16" width="30" height="48" rx="6" fill="#f28ca0"/><rect x="38" y="14" width="14" height="52" fill="#c0c4cc"/>`,
  );
}

/** Ruler, viewBox 0 0 420 70. */
export function ruler(c = '#5ec8f2'): string {
  const ticks = Array.from({ length: 27 }, (_, i) => `<rect x="${18 + i * 14.6}" y="6" width="3" height="${i % 5 === 0 ? 26 : 14}" fill="${darken(c, 0.45)}"/>`).join('');
  return svg('0 0 420 70', `<rect x="4" y="4" width="412" height="62" rx="8" fill="${c}" opacity=".95"/>${ticks}`);
}

/** Spiral notebook, viewBox -110 -140 220 280. */
export function notebook(cover = '#ff6b6b'): string {
  const rings = Array.from({ length: 9 }, (_, i) => `<rect x="-98" y="${-118 + i * 28}" width="22" height="9" rx="4.5" fill="#c9ced8"/>`).join('');
  return svg(
    '-110 -140 220 280',
    `<rect x="-86" y="-130" width="186" height="262" rx="14" fill="${darken(cover, 0.2)}"/><rect x="-90" y="-134" width="186" height="262" rx="14" fill="${cover}"/>
<rect x="-40" y="-80" width="110" height="56" rx="8" fill="#fff" opacity=".92"/><rect x="-28" y="-62" width="80" height="6" rx="3" fill="${cover}"/><rect x="-20" y="-46" width="64" height="5" rx="2.5" fill="#c9ced8"/>${rings}`,
  );
}

/** Backpack, viewBox -110 -150 220 290. */
export function backpack(c = '#4f7cff'): string {
  return svg(
    '-110 -150 220 290',
    `<path d="M-40 -110 Q-40 -146 0 -146 Q40 -146 40 -110" stroke="${darken(c, 0.3)}" stroke-width="12" fill="none"/>
<path d="M-90 -50 Q-90 -116 0 -116 Q90 -116 90 -50 L90 116 Q90 132 74 132 L-74 132 Q-90 132 -90 116 Z" fill="${c}"/>
<path d="M-60 10 L60 10 L60 100 Q60 112 48 112 L-48 112 Q-60 112 -60 100 Z" fill="${darken(c, 0.15)}"/><rect x="-60" y="10" width="120" height="20" fill="${darken(c, 0.25)}"/>
<rect x="-12" y="24" width="24" height="14" rx="4" fill="#ffd23f"/><path d="M-70 -60 Q0 -84 70 -60" stroke="${lighten(c, 0.3)}" stroke-width="6" fill="none"/>`,
  );
}

// ------------------------------------------------------------------ ramadan

/** Crescent moon with a star, viewBox -100 -100 200 200. */
export function crescent(uid: string, gold = '#f5c451'): string {
  return svg(
    '-100 -100 200 200',
    `<defs>${lin(`${uid}-moon`, [
      ['0', lighten(gold, 0.35)],
      ['1', darken(gold, 0.15)],
    ])}<mask id="${uid}-cm"><rect x="-100" y="-100" width="200" height="200" fill="#fff"/><circle cx="34" cy="-22" r="70" fill="#000"/></mask></defs>
<circle r="86" fill="url(#${uid}-moon)" mask="url(#${uid}-cm)"/>
<path d="M52 18 L58 34 L75 35 L62 45 L67 62 L52 52 L37 62 L42 45 L29 35 L46 34 Z" fill="${gold}"/>`,
  );
}

/** Hanging lantern (fanous) incl. string, viewBox -60 -260 120 400. */
export function lantern(uid: string, gold = '#e9b949', glass = '#ff9f43'): string {
  return svg(
    '-60 -260 120 400',
    `<defs>${rad(`${uid}-lg`, [
      ['0', '#fff6d5'],
      ['0.5', glass],
      ['1', darken(glass, 0.35)],
    ])}</defs>
<path d="M0 -260 L0 -96" stroke="${gold}" stroke-width="3"/><circle cx="0" cy="-92" r="8" fill="none" stroke="${gold}" stroke-width="4"/>
<path d="M-26 -84 L26 -84 L36 -60 L-36 -60 Z" fill="${gold}"/>
<path d="M-36 -60 L36 -60 L46 40 L-46 40 Z" fill="url(#${uid}-lg)"/>
<path d="M-12 -60 L-16 40 M12 -60 L16 40 M-36 -60 L-46 40 M36 -60 L46 40" stroke="${gold}" stroke-width="4"/>
<path d="M-40 -10 L40 -10" stroke="${gold}" stroke-width="3" opacity=".8"/>
<path d="M-50 40 L50 40 L36 64 L-36 64 Z" fill="${gold}"/><path d="M-10 64 L10 64 L0 90 Z" fill="${gold}"/>`,
  );
}

/** Mosque silhouette skyline, viewBox 0 0 1000 300 (bottom aligned). */
export function mosqueSkyline(c: string): string {
  return svg(
    '0 0 1000 300',
    `<path fill="${c}" d="M0 300 L0 230 L120 230 L120 200 Q190 120 260 200 L260 230 L330 230 L330 90 L338 60 L346 90 L346 230 L380 230 L380 170 Q500 20 620 170 L620 230 L654 230 L654 90 L662 60 L670 90 L670 230 L740 230 L740 200 Q810 120 880 200 L880 230 L1000 230 L1000 300 Z"/>
<path fill="${c}" d="M497 40 L503 40 L503 10 L497 10 Z"/><circle cx="500" cy="8" r="7" fill="${c}"/>`,
  );
}

// ------------------------------------------------------------------ icons

/** Light bulb icon, viewBox -60 -80 120 160. */
export function bulb(c = '#ffd23f'): string {
  return svg(
    '-60 -80 120 160',
    `<g stroke="${c}" stroke-width="6" stroke-linecap="round" opacity=".9"><path d="M0 -78 L0 -66"/><path d="M-50 -50 L-42 -42"/><path d="M50 -50 L42 -42"/><path d="M-58 -6 L-46 -6"/><path d="M58 -6 L46 -6"/></g>
<path d="M0 -56 C-30 -56 -40 -32 -40 -14 C-40 6 -24 18 -20 36 L20 36 C24 18 40 6 40 -14 C40 -32 30 -56 0 -56 Z" fill="${c}"/>
<rect x="-20" y="40" width="40" height="10" rx="4" fill="#8a8fa3"/><rect x="-16" y="54" width="32" height="10" rx="4" fill="#6c7186"/>
<path d="M-12 -26 Q-24 -16 -18 0" stroke="#fff" stroke-width="6" fill="none" opacity=".6" stroke-linecap="round"/>`,
  );
}

/** Graduation cap, viewBox -120 -70 240 150. */
export function gradCap(c = '#1f2a44', tassel = '#ffd23f'): string {
  return svg(
    '-120 -70 240 150',
    `<path d="M-70 10 L-70 50 Q0 84 70 50 L70 10 Z" fill="${darken(c, 0.15)}"/><path d="M0 -60 L116 -10 L0 40 L-116 -10 Z" fill="${c}"/>
<path d="M0 -10 L86 2 L86 52" stroke="${tassel}" stroke-width="5" fill="none"/><rect x="80" y="50" width="12" height="24" rx="3" fill="${tassel}"/><circle cx="0" cy="-10" r="7" fill="${tassel}"/>`,
  );
}

/** Open book, viewBox -130 -80 260 160. */
export function openBook(c = '#4f7cff'): string {
  return svg(
    '-130 -80 260 160',
    `<path d="M0 -50 Q-60 -80 -124 -60 L-124 64 Q-60 44 0 72 Q60 44 124 64 L124 -60 Q60 -80 0 -50 Z" fill="${c}"/>
<path d="M0 -44 Q-56 -70 -114 -52 L-114 54 Q-56 36 0 62 Z" fill="#fff"/><path d="M0 -44 Q56 -70 114 -52 L114 54 Q56 36 0 62 Z" fill="#f3f4f8"/>
<g stroke="#c9ced8" stroke-width="4" stroke-linecap="round"><path d="M-96 -30 L-20 -22"/><path d="M-96 -10 L-20 -2"/><path d="M-96 10 L-30 16"/><path d="M20 -22 L96 -30"/><path d="M20 -2 L96 -10"/><path d="M30 16 L96 10"/></g>`,
  );
}

/** Check mark in a circle, viewBox -50 -50 100 100. */
export function checkCircle(c: string, fg = '#fff'): string {
  return svg('-50 -50 100 100', `<circle r="46" fill="${c}"/><path d="M-22 2 L-6 18 L24 -16" stroke="${fg}" stroke-width="10" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
}

/** Persian-style quotation mark («), viewBox 0 0 120 100. */
export function quoteMark(c: string): string {
  return svg(
    '0 0 120 100',
    `<path fill="${c}" d="M14 54 C14 26 30 10 56 4 L60 16 C44 22 36 32 36 44 L52 44 L52 92 L14 92 Z M68 54 C68 26 84 10 110 4 L114 16 C98 22 90 32 90 44 L106 44 L106 92 L68 92 Z"/>`,
  );
}

/** Heart icon, viewBox -50 -46 100 92. */
export function heart(c: string): string {
  return svg('-50 -46 100 92', `<path fill="${c}" d="M0 40 C-60 0 -52 -44 -22 -44 C-8 -44 0 -32 0 -26 C0 -32 8 -44 22 -44 C52 -44 60 0 0 40 Z"/>`);
}

/** Bell icon, viewBox -50 -54 100 108. */
export function bell(c: string): string {
  return svg('-50 -54 100 108', `<path fill="${c}" d="M0 -48 C24 -48 36 -28 36 -4 L36 18 L46 32 L-46 32 L-36 18 L-36 -4 C-36 -28 -24 -48 0 -48 Z"/><circle cy="42" r="10" fill="${c}"/><circle cy="-50" r="6" fill="${c}"/>`);
}

/** Bookmark icon, viewBox -40 -50 80 100. */
export function bookmark(c: string): string {
  return svg('-40 -50 80 100', `<path fill="${c}" d="M-30 -46 L30 -46 L30 46 L0 22 L-30 46 Z"/>`);
}

/** Play button, viewBox -50 -50 100 100. */
export function playIcon(c: string, fg: string): string {
  return svg('-50 -50 100 100', `<circle r="48" fill="${c}"/><path d="M-12 -22 L24 0 L-12 22 Z" fill="${fg}"/>`);
}

/** Four-point sparkle, viewBox -50 -50 100 100. */
export function sparkle(c: string): string {
  return svg('-50 -50 100 100', `<path fill="${c}" d="M0 -50 C6 -12 12 -6 50 0 C12 6 6 12 0 50 C-6 12 -12 6 -50 0 C-12 -6 -6 -12 0 -50 Z"/>`);
}

/** Five-point star, viewBox -50 -50 100 100. */
export function star(c: string): string {
  return svg('-50 -50 100 100', `<path fill="${c}" d="M0 -48 L14 -16 L48 -14 L22 8 L30 42 L0 24 L-30 42 L-22 8 L-48 -14 L-14 -16 Z"/>`);
}

/** Truck (delivery) icon, viewBox 0 0 160 100. */
export function truck(c: string, wheel = '#1d1d24'): string {
  return svg(
    '0 0 160 100',
    `<rect x="4" y="14" width="96" height="60" rx="8" fill="${c}"/><path d="M100 34 L132 34 L154 56 L154 74 L100 74 Z" fill="${darken(c, 0.15)}"/><rect x="112" y="40" width="20" height="16" rx="3" fill="#fff" opacity=".8"/>
<circle cx="36" cy="80" r="14" fill="${wheel}"/><circle cx="36" cy="80" r="5" fill="#fff"/><circle cx="126" cy="80" r="14" fill="${wheel}"/><circle cx="126" cy="80" r="5" fill="#fff"/>
<path d="M-20 30 L-2 30 M-30 46 L-2 46 M-16 62 L-2 62" stroke="${c}" stroke-width="6" stroke-linecap="round"/>`,
  );
}

// ------------------------------------------------------------------ patterns

/** URL-encode an SVG for use in a CSS `url("data:image/svg+xml,…")`. */
export function svgDataUri(svgMarkup: string): string {
  return `url("data:image/svg+xml,${encodeURIComponent(svgMarkup).replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29')}")`;
}

/** Eight-point star (girih) tile pattern for CSS backgrounds. */
export function girihPattern(stroke: string, opacity = 0.18, size = 120): string {
  const h = size / 2;
  const r1 = size * 0.36;
  const r2 = size * 0.2;
  const pts: string[] = [];
  for (let i = 0; i < 16; i++) {
    const r = i % 2 === 0 ? r1 : r2;
    const a = (i * Math.PI) / 8;
    pts.push(`${Math.round((h + Math.cos(a) * r) * 10) / 10},${Math.round((h + Math.sin(a) * r) * 10) / 10}`);
  }
  const inner = `<polygon points="${pts.join(' ')}" fill="none" stroke="${stroke}" stroke-width="2" opacity="${opacity}"/><circle cx="${h}" cy="${h}" r="${size * 0.08}" fill="none" stroke="${stroke}" stroke-width="2" opacity="${opacity}"/><path d="M0 0 L${size * 0.14} 0 M0 0 L0 ${size * 0.14} M${size} 0 L${size * 0.86} 0 M${size} 0 L${size} ${size * 0.14} M0 ${size} L${size * 0.14} ${size} M0 ${size} L0 ${size * 0.86} M${size} ${size} L${size * 0.86} ${size} M${size} ${size} L${size} ${size * 0.86}" stroke="${stroke}" stroke-width="2" opacity="${opacity}"/>`;
  return svgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${inner}</svg>`);
}

/** Dotted grid pattern. */
export function dotPattern(c: string, opacity = 0.25, size = 40): string {
  return svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size * 0.06}" fill="${c}" opacity="${opacity}"/></svg>`,
  );
}

/** Notebook-paper lines (horizontal rules + red margin). */
export function paperPattern(line = '#9cc9f5', size = 64): string {
  return svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect y="${size - 3}" width="${size}" height="3" fill="${line}" opacity=".55"/></svg>`,
  );
}

/** Diagonal stripes pattern (e.g. Black Friday tape). */
export function stripePattern(a: string, b: string, size = 60): string {
  return svgDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 60 60"><rect width="60" height="60" fill="${a}"/><path d="M0 60 L60 0 L60 30 L30 60 Z M0 30 L30 0 L0 0 Z" fill="${b}"/></svg>`,
  );
}

/** Persian pointed arch outline (double line), viewBox 0 0 600 900; open at the bottom. */
export function archFrame(c: string, opacity = 1): string {
  const arch = (i: number) =>
    `M${40 + i} 900 V${340 + i * 0.4} C${40 + i} ${200 + i * 0.6} ${180 + i * 0.4} ${120 + i * 0.8} 300 ${30 + i * 1.3} C${420 - i * 0.4} ${120 + i * 0.8} ${560 - i} ${200 + i * 0.6} ${560 - i} ${340 + i * 0.4} V900`;
  return svg(
    '0 0 600 900',
    `<g fill="none" stroke="${c}" opacity="${opacity}" stroke-linecap="round"><path d="${arch(0)}" stroke-width="5"/><path d="${arch(18)}" stroke-width="2"/></g><circle cx="300" cy="14" r="9" fill="${c}" opacity="${opacity}"/>`,
    ' preserveAspectRatio="none"',
  );
}

/** Islimi-style corner ornament, viewBox 0 0 200 200 (top-left corner; mirror via CSS scale). */
export function cornerOrnament(c: string): string {
  return svg(
    '0 0 200 200',
    `<g fill="none" stroke="${c}" stroke-width="4" stroke-linecap="round"><path d="M8 190 L8 30 Q8 8 30 8 L190 8"/><path d="M24 150 Q24 24 150 24"/>
<path d="M40 110 C40 60 60 40 110 40"/><path d="M56 86 C70 70 70 56 86 56"/></g>
<g fill="${c}"><path d="M30 30 C50 30 60 44 60 60 C44 60 30 50 30 30 Z"/><circle cx="150" cy="24" r="6"/><circle cx="24" cy="150" r="6"/><path d="M110 40 c10 -12 24 -12 30 0 c-10 10 -22 10 -30 0 Z"/><path d="M40 110 c-12 10 -12 24 0 30 c10 -10 10 -22 0 -30 Z"/></g>`,
  );
}

/** Blend helper for consumers that need a mid colour. */
export const midColor = (a: string, b: string): string => mix(a, b, 0.5);
