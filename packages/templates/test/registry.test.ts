import { describe, expect, it } from 'vitest';
import { templateMetaSchema } from '@tadvingari/shared';
import { ALL_TEMPLATES, escapeHtml, getTemplate, jsLiteral, listTemplates, TemplateRegistry, type TemplateDef } from '../src/index';

const fake = (id: string, over: Partial<TemplateDef['meta']> = {}): TemplateDef => ({
  meta: {
    id,
    kind: 'motion',
    category: 'shop',
    nameFa: 'برچسب قیمت',
    descriptionFa: 'نمایش قیمت',
    tags: ['حراج'],
    premium: false,
    aspects: ['9:16'],
    params: [],
    defaultDuration: 3,
    ...over,
  },
  render: () => ({ html: '', css: '', script: '' }),
});

describe('TemplateRegistry', () => {
  it('filters by kind, category, occasion, aspect, premium and Persian query', () => {
    const r = new TemplateRegistry([
      fake('motion.price'),
      fake('scene.nowruz', { kind: 'scene', category: 'occasion', occasion: 'nowruz', nameFa: 'نوروز مبارک', tags: ['بهار'], aspects: ['9:16', '1:1'], premium: true }),
      fake('caption.pop', { kind: 'caption', category: 'general', nameFa: 'زیرنویس پاپ', tags: [] }),
    ]);
    expect(r.size).toBe(3);
    expect(r.list({ kind: 'scene' }).map((d) => d.meta.id)).toEqual(['scene.nowruz']);
    expect(r.list({ aspect: '1:1' }).map((d) => d.meta.id)).toEqual(['scene.nowruz']);
    expect(r.list({ premium: false })).toHaveLength(2);
    expect(r.list({ occasion: 'nowruz' })).toHaveLength(1);
    expect(r.list({ q: 'نوروز' }).map((d) => d.meta.id)).toEqual(['scene.nowruz']);
    // Arabic yeh/kaf in the query still match Persian text
    expect(r.list({ q: 'زيرنويس' }).map((d) => d.meta.id)).toEqual(['caption.pop']);
    expect(r.get('motion.price')?.meta.nameFa).toBe('برچسب قیمت');
    expect(() => r.register(fake('motion.price'))).toThrow(/duplicate/);
    expect(r.unregister('motion.price')).toBe(true);
    expect(r.size).toBe(2);
  });

  it('built-in templates have valid, unique metadata', () => {
    const ids = new Set<string>();
    for (const def of ALL_TEMPLATES) {
      expect(templateMetaSchema.safeParse(def.meta).success).toBe(true);
      expect(ids.has(def.meta.id)).toBe(false);
      ids.add(def.meta.id);
    }
    expect(listTemplates()).toHaveLength(ALL_TEMPLATES.length);
    expect(getTemplate('does.not.exist')).toBeUndefined();
  });
});

describe('util', () => {
  it('escapes HTML and JS literals', () => {
    expect(escapeHtml(`<b a="1">'&'</b>`)).toBe('&lt;b a=&quot;1&quot;&gt;&#39;&amp;&#39;&lt;/b&gt;');
    expect(jsLiteral('</script>')).toBe('"\\u003c/script\\u003e"');
  });
});
