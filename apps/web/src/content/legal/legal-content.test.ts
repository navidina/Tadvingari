import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMarkdown, splitPlaceholders } from '@/components/marketing/markdown-parse';
import { LEGAL_DOCS, LICENSE_TEXTS } from './generated';
import { buildLegalContent, GENERATED_FILE } from './sources';

const webDir = path.resolve(import.meta.dirname, '../../..');

describe('in-app legal content', () => {
  it('matches docs/legal, NOTICE, third_party and the font packages (run `pnpm --filter @tadvingari/web legal` after editing them)', async () => {
    const current = await readFile(path.join(webDir, GENERATED_FILE), 'utf8');
    expect(current === (await buildLegalContent(webDir)), `${GENERATED_FILE} is out of date`).toBe(true);
  });

  it('keeps the ‹…› placeholders of the drafts', () => {
    expect(LEGAL_DOCS['terms-fa.md']).toContain('‹نام حقوقی ثبت‌شده›');
    expect(LEGAL_DOCS['privacy-fa.md']).toContain('‹ایمیل حریم خصوصی›');
    expect(LEGAL_DOCS['content-policy-fa.md']).toContain('‹ایمیل حقوقی›');
  });

  it('has every licence text the /licenses page shows', () => {
    expect(LICENSE_TEXTS.apache2).toContain('Apache License');
    expect(LICENSE_TEXTS.apache2).toContain('Version 2.0');
    expect(LICENSE_TEXTS.hyperframesNotice).toContain('0.10.10');
    expect(LICENSE_TEXTS.unicode).toMatch(/UNICODE LICENSE V3/i);
    expect(LICENSE_TEXTS.notice).toContain('GSAP');
    expect(LICENSE_TEXTS.fonts.map((f) => f.pkg)).toEqual(['vazirmatn', 'sahel-font', 'samim-font', 'shabnam-font']);
    for (const f of LICENSE_TEXTS.fonts) {
      expect(f.license).toContain('SIL OPEN FONT LICENSE Version 1.1');
      expect(f.version).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it('every legal document starts with a title and parses into blocks', () => {
    for (const src of Object.values(LEGAL_DOCS)) {
      const blocks = parseMarkdown(src);
      expect(blocks[0]).toMatchObject({ type: 'heading', level: 1 });
      expect(blocks.length).toBeGreaterThan(10);
    }
  });
});

describe('splitPlaceholders', () => {
  it('marks ‹…› spans and keeps the brackets', () => {
    expect(splitPlaceholders('شناسهٔ ملی ‹…›، نشانی ‹نشانی دفتر›.')).toEqual([
      { text: 'شناسهٔ ملی ', placeholder: false },
      { text: '‹…›', placeholder: true },
      { text: '، نشانی ', placeholder: false },
      { text: '‹نشانی دفتر›', placeholder: true },
      { text: '.', placeholder: false },
    ]);
  });
  it('returns plain text unchanged', () => {
    expect(splitPlaceholders('بدون جای خالی')).toEqual([{ text: 'بدون جای خالی', placeholder: false }]);
    expect(splitPlaceholders('')).toEqual([]);
  });
});
