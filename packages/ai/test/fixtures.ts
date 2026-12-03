import type { CaptionSegment, TemplateMeta } from '@tadvingari/shared';
import { summarizeTemplateCatalog, type TemplateCatalogEntry } from '../src/index';

export const TEMPLATE_METAS: TemplateMeta[] = [
  {
    id: 'caption.karaoke-pop',
    kind: 'caption',
    category: 'social',
    nameFa: 'کارائوکه',
    descriptionFa: 'زیرنویس کلمه‌به‌کلمه با رنگ تأکیدی',
    tags: ['زیرنویس'],
    premium: false,
    aspects: ['9:16', '1:1', '16:9'],
    params: [{ key: 'highlightColor', labelFa: 'رنگ تأکید', type: 'color', default: '#facc15' }],
    defaultDuration: 5,
  },
  {
    id: 'scene.nowruz-sabzeh',
    kind: 'scene',
    category: 'occasion',
    occasion: 'nowruz',
    nameFa: 'سبزه نوروزی',
    descriptionFa: 'صحنهٔ تبریک نوروز با سبزه و ماهی قرمز',
    tags: ['نوروز', 'عید'],
    premium: false,
    aspects: ['9:16', '1:1'],
    params: [
      { key: 'title', labelFa: 'عنوان', type: 'text', default: 'نوروز مبارک', maxLength: 40 },
      { key: 'subtitle', labelFa: 'زیرعنوان', type: 'text', default: 'سال نو مبارک', maxLength: 60 },
      { key: 'accent', labelFa: 'رنگ', type: 'color', default: '#16a34a' },
    ],
    defaultDuration: 6,
  },
  {
    id: 'scene.shop-sale',
    kind: 'scene',
    category: 'shop',
    nameFa: 'حراج',
    descriptionFa: 'صحنهٔ تخفیف و حراج',
    tags: ['تخفیف'],
    premium: false,
    aspects: ['9:16', '1:1', '16:9'],
    params: [
      { key: 'headline', labelFa: 'تیتر', type: 'text', default: 'حراج ویژه', maxLength: 30 },
      { key: 'percent', labelFa: 'درصد', type: 'number', default: 20, min: 5, max: 90 },
      { key: 'layout', labelFa: 'چیدمان', type: 'select', default: 'center', options: [{ value: 'center', labelFa: 'وسط' }, { value: 'top', labelFa: 'بالا' }] },
      { key: 'productImage', labelFa: 'تصویر محصول', type: 'image', default: '' },
    ],
    defaultDuration: 5,
  },
  {
    id: 'motion.title-pop',
    kind: 'motion',
    category: 'general',
    nameFa: 'عنوان پرشی',
    descriptionFa: 'عنوان متحرک',
    tags: ['عنوان'],
    premium: false,
    aspects: ['9:16', '1:1', '16:9'],
    params: [
      { key: 'text', labelFa: 'متن', type: 'text', default: 'عنوان', maxLength: 50 },
      { key: 'bold', labelFa: 'ضخیم', type: 'boolean', default: true },
    ],
    defaultDuration: 3,
  },
];

export const CATALOG: TemplateCatalogEntry[] = summarizeTemplateCatalog(TEMPLATE_METAS, { aspect: '9:16' });

export function transcriptSegments(): CaptionSegment[] {
  const lines = [
    'سلام به همه دوستان عزیز',
    'امروز می‌خواهم دربارهٔ یک نکتهٔ مهم صحبت کنم',
    'چرا بیشتر مردم این اشتباه ساده را تکرار می‌کنند؟',
    'راز موفقیت در کسب‌وکار کوچک صبر است',
    'اولین نکته این است که هر روز ۱۰ دقیقه وقت بگذارید',
    'دومین نکته این است که از مشتری‌ها بازخورد بگیرید!',
    'خب بریم سراغ قسمت بعدی',
    'در این قسمت دربارهٔ قیمت‌گذاری حرف می‌زنیم',
    'بهترین قیمت همیشه ارزان‌ترین قیمت نیست',
    'ممنون که همراه ما بودید',
  ];
  let t = 0;
  return lines.map((text, i) => {
    const words = text.split(' ');
    const start = t;
    const seg: CaptionSegment = {
      id: `s${i}`,
      start,
      end: start + words.length * 0.5,
      words: words.map((wd, k) => ({ text: wd, start: start + k * 0.5, end: start + k * 0.5 + 0.4 })),
    };
    t = seg.end + 0.6;
    return seg;
  });
}
