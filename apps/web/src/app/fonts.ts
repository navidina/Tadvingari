import localFont from 'next/font/local';

/**
 * Vazirmatn (OFL) self-hosted from the `vazirmatn` npm package — no Google Fonts / CDN.
 * Exposed as the CSS variable `--font-vazirmatn` (used by Tailwind's `font-sans`).
 */
export const vazirmatn = localFont({
  src: '../../node_modules/vazirmatn/fonts/webfonts/Vazirmatn[wght].woff2',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  variable: '--font-vazirmatn',
  preload: true,
  fallback: ['Tahoma', 'system-ui', 'sans-serif'],
});
