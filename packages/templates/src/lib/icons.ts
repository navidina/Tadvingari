/*
 * Inline SVG icons (generic shapes, no third-party brand marks). All use `currentColor` unless a
 * colour is passed, so templates colour them with CSS.
 */

const svg = (viewBox: string, body: string, cls = '') =>
  `<svg${cls ? ` class="${cls}"` : ''} viewBox="${viewBox}" aria-hidden="true" focusable="false">${body}</svg>`;

export const icons = {
  /** Arrow pointing left — "forward" in RTL layouts. */
  arrow: (cls = '') => svg('0 0 24 24', '<path d="M20 12H5M11 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>', cls),
  cart: (cls = '') =>
    svg('0 0 24 24', '<path d="M3 4h2.2l2.3 10.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.4-1.1L21 8H6.3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="9.5" cy="19.5" r="1.6" fill="currentColor"/><circle cx="17" cy="19.5" r="1.6" fill="currentColor"/>', cls),
  link: (cls = '') =>
    svg('0 0 24 24', '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>', cls),
  phone: (cls = '') =>
    svg('0 0 24 24', '<path d="M6.6 3.5h2.6l1.4 4.2-2 1.4a12 12 0 0 0 6.3 6.3l1.4-2 4.2 1.4v2.6A2 2 0 0 1 18.4 20 16 16 0 0 1 4 5.6a2 2 0 0 1 2.6-2.1z" fill="currentColor"/>', cls),
  /** Check mark; `pathLength=1` lets scripts draw it with stroke-dashoffset 1 → 0. */
  check: (cls = '') => svg('0 0 24 24', '<path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>', cls),
  heart: (cls = '') => svg('0 0 24 24', '<path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.6 1.2 5.4 3.2 1.8-2 3.3-3.2 5.4-3.2 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z" fill="currentColor"/>', cls),
  /** Pointing hand cursor. */
  hand: (cls = '') =>
    svg('0 0 24 24', '<path d="M9 11V4.5a1.5 1.5 0 0 1 3 0V10l.2-1a1.5 1.5 0 0 1 2.9.6V11l.3-.6a1.5 1.5 0 0 1 2.7 1.2V12l.2-.3a1.4 1.4 0 0 1 2.5 1.2l-1.2 4.6A6 6 0 0 1 13.8 22h-2a6 6 0 0 1-4.6-2.2l-3.3-4.1a1.5 1.5 0 0 1 2.2-2L9 16z" fill="#ffffff" stroke="#111111" stroke-width="1.3" stroke-linejoin="round"/>', cls),
  sparkle: (cls = '') => svg('0 0 24 24', '<path d="M12 1.5l2.4 7.1 7.1 2.4-7.1 2.4L12 20.5l-2.4-7.1L2.5 11l7.1-2.4z" fill="currentColor"/>', cls),
  /** Generic platform glyphs (not brand logos). */
  camera: (cls = '') =>
    svg('0 0 24 24', '<rect x="3" y="3" width="18" height="18" rx="5.5" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="17.3" cy="6.7" r="1.3" fill="currentColor"/>', cls),
  play: (cls = '') => svg('0 0 24 24', '<rect x="2" y="5" width="20" height="14" rx="4.5" fill="currentColor"/><path d="M10 9v6l5.2-3z" fill="#ffffff"/>', cls),
  plane: (cls = '') => svg('0 0 24 24', '<path d="M21.5 3.5L2.8 10.8c-.9.4-.9 1.6 0 1.9l4.6 1.5 1.8 5.6c.3.8 1.3 1 1.9.4l2.6-2.5 4.6 3.4c.7.5 1.7.1 1.9-.7l3-15.2c.2-1-.8-1.9-1.7-1.6zM9.6 14.4l8.3-7.3-6.6 8.3-.4 3.3z" fill="currentColor"/>', cls),
  user: (cls = '') => svg('0 0 24 24', '<circle cx="12" cy="8.5" r="4.2" fill="currentColor"/><path d="M3.8 21a8.2 8.2 0 0 1 16.4 0z" fill="currentColor"/>', cls),
  bell: (cls = '') => svg('0 0 24 24', '<path d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6zM9.5 19a2.5 2.5 0 0 0 5 0z" fill="currentColor"/>', cls),
};

export type IconName = keyof typeof icons;

/** Star-burst polygon points (for badges) centred on 0,0. */
export function starburstPoints(spikes: number, outer: number, inner: number): string {
  const pts: string[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (Math.PI * i) / spikes - Math.PI / 2;
    pts.push(`${(Math.cos(a) * r).toFixed(2)},${(Math.sin(a) * r).toFixed(2)}`);
  }
  return pts.join(' ');
}
