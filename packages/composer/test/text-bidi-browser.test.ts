/*
 * Browser test: word-animated text clips (typewriter / word-pop) wrap every word in an
 * inline-block span. Inline-blocks are bidi-neutral, so the visual word order must still read
 * right-to-left for Persian lines and keep English runs (with their numbers) left-to-right.
 */
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TEXT_STYLE, DEFAULT_TRANSFORM, emptyProjectDoc, type TextClip } from '@tadvingari/shared';
import { buildPreviewDocument } from '../src/index';

const CHROMIUM = [
  '/opt/pw-browsers/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell',
  '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome',
  process.env.CHROMIUM_PATH ?? '',
]
  .filter(Boolean)
  .find((p) => existsSync(p));

const TEXTS: Array<{ text: string; lines: string[][] }> = [
  // Persian line with an English product name: Persian reads RTL, "iPhone 15 Pro" stays LTR.
  { text: 'قیمت iPhone 15 Pro فقط', lines: [['فقط', 'iPhone', '15', 'Pro', 'قیمت']] },
  // Starts with English but is Persian text: the Persian words must not be reversed.
  { text: 'Instagram رو باز کنید', lines: [['کنید', 'باز', 'رو', 'Instagram']] },
  // Pure Persian.
  { text: 'سلام دنیای خوب', lines: [['خوب', 'دنیای', 'سلام']] },
  // Pure English stays LTR.
  { text: 'Hello big world', lines: [['Hello', 'big', 'world']] },
  // Each line keeps its own direction.
  { text: 'Hello world\nسلام دنیا', lines: [['Hello', 'world'], ['دنیا', 'سلام']] },
];

describe.skipIf(!CHROMIUM)('word-animated text clips keep the bidi word order (real browser)', () => {
  it.each(['typewriter', 'word-pop'] as const)('%s', async (animation) => {
    const doc = emptyProjectDoc('16:9');
    doc.duration = 2;
    doc.tracks = TEXTS.map((t, i) => ({
      id: `tr${i}`,
      kind: 'text' as const,
      clips: [
        {
          id: `c${i}`,
          kind: 'text',
          text: t.text,
          style: { ...DEFAULT_TEXT_STYLE, fontSize: 40 },
          animation,
          start: 0,
          duration: 2,
          transform: { ...DEFAULT_TRANSFORM, y: 10 + i * 18 },
        } satisfies TextClip,
      ],
    }));
    const { html } = buildPreviewDocument(doc, {
      quality: '720p',
      watermark: false,
      staticBaseUrl: 'http://127.0.0.1:9/hf',
      resolveAsset: () => {
        throw new Error('no assets');
      },
    });
    // Static layout only: no runtime/GSAP (word tweens only touch opacity/scale), clips visible.
    const page0 = html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
      .replace(/@font-face\{[^}]*\}/g, '')
      .replace('</style>', '.clip{visibility:visible !important;}</style>');

    const browser = await chromium.launch({ executablePath: CHROMIUM });
    try {
      const page = await browser.newPage();
      await page.setContent(page0, { waitUntil: 'load' });
      const visual = await page.evaluate((n) => {
        const out: string[][][] = [];
        for (let i = 0; i < n; i++) {
          const tx = document.querySelector(`#tx_t${i}_0`)!;
          const words = [...tx.querySelectorAll('.tv-w')].map((w) => ({ text: w.textContent ?? '', r: w.getBoundingClientRect() }));
          const tops = [...new Set(words.map((w) => Math.round(w.r.top)))].sort((a, b) => a - b);
          out.push(
            tops.map((top) =>
              words
                .filter((w) => Math.round(w.r.top) === top)
                .sort((a, b) => a.r.left - b.r.left)
                .map((w) => w.text),
            ),
          );
        }
        return out;
      }, TEXTS.length);
      // visual order, left → right, per rendered line
      expect(visual).toEqual(TEXTS.map((t) => t.lines));
    } finally {
      await browser.close();
    }
  }, 60_000);
});
