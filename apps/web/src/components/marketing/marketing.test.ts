import { afterEach, describe, expect, it, vi } from 'vitest';
import { readReferralCode, rememberReferralCode, REFERRAL_STORAGE_KEY } from '@/lib/api/growth';
import { mapDocHref, parseMarkdown } from './markdown-parse';
import { waitlistShareLink } from './share';

describe('waitlistShareLink', () => {
  it('adds share UTM tags and the referral code', () => {
    const url = new URL(waitlistShareLink('https://tadvingari.ir', 'ALI123'));
    expect(url.pathname).toBe('/');
    expect(url.searchParams.get('utm_source')).toBe('waitlist_share');
    expect(url.searchParams.get('utm_medium')).toBe('referral');
    expect(url.searchParams.get('ref')).toBe('ALI123');
    expect(new URL(waitlistShareLink('https://tadvingari.ir', null)).searchParams.has('ref')).toBe(false);
  });
});

describe('referral code storage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('remembers a code for 30 days', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    rememberReferralCode('  FRIEND  ');
    expect(JSON.parse(store.get(REFERRAL_STORAGE_KEY)!).code).toBe('FRIEND');
    expect(readReferralCode()).toBe('FRIEND');
    expect(readReferralCode(Date.now() + 31 * 86_400_000)).toBeNull();
  });

  it('survives unavailable storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => rememberReferralCode('X')).not.toThrow();
    expect(readReferralCode()).toBeNull();
  });
});

describe('markdown', () => {
  it('parses headings, lists, quotes, tables, code and rules', () => {
    const src = [
      '# شرایط استفاده',
      '',
      'متن **مهم** و [حریم خصوصی](./privacy.md).',
      'ادامهٔ همان بند.',
      '',
      '- اول',
      '- دوم',
      '  ادامهٔ دوم',
      '',
      '1. یک',
      '2. دو',
      '',
      '> نقل قول',
      '',
      '| ستون | مقدار |',
      '| --- | --- |',
      '| الف | ۱ |',
      '',
      '```json',
      '{"a":1}',
      '```',
      '---',
    ].join('\n');
    const blocks = parseMarkdown(src);
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'list', 'quote', 'table', 'code', 'rule']);
    expect(blocks[1]).toEqual({ type: 'paragraph', text: 'متن **مهم** و [حریم خصوصی](./privacy.md). ادامهٔ همان بند.' });
    expect(blocks[2]).toEqual({ type: 'list', ordered: false, items: ['اول', 'دوم ادامهٔ دوم'] });
    expect(blocks[3]).toMatchObject({ ordered: true, items: ['یک', 'دو'] });
    expect(blocks[5]).toEqual({ type: 'table', header: ['ستون', 'مقدار'], rows: [['الف', '۱']] });
    expect(blocks[6]).toEqual({ type: 'code', lang: 'json', text: '{"a":1}' });
  });

  it('maps links to other legal docs onto site routes', () => {
    const routes = { 'privacy.md': '/privacy' };
    expect(mapDocHref('./privacy.md#cookies', routes)).toBe('/privacy');
    expect(mapDocHref('https://example.com', routes)).toBe('https://example.com');
  });
});
