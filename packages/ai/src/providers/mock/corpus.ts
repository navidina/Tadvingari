import type { Language } from '@tadvingari/shared';

/** Plausible speech used by the mock STT (reels / small-business talk). */
export const MOCK_SENTENCES: Record<Language, string[]> = {
  fa: [
    'سلام به همه دوستان عزیز',
    'امروز می‌خواهم یک نکتهٔ خیلی مهم را با شما در میان بگذارم',
    'این محصول با بهترین کیفیت و قیمت مناسب تولید شده است',
    'اگر تا حالا از آن استفاده نکرده‌اید حتماً امتحانش کنید',
    'برای سفارش کافی است به صفحهٔ ما پیام بدهید',
    'ارسال به سراسر کشور رایگان است',
    'چرا بیشتر مردم این اشتباه ساده را تکرار می‌کنند',
    'راز موفقیت در کسب‌وکار کوچک صبر و پشتکار است',
    'تخفیف ویژهٔ نوروزی فقط تا آخر این هفته فعال است',
    'لطفاً نظرتان را در بخش دیدگاه‌ها برای ما بنویسید',
    'ما سعی می‌کنیم هر روز محتوای بهتری برایتان بسازیم',
    'این ویدیو را برای دوستانتان هم بفرستید',
    'در قسمت بعدی دربارهٔ روش‌های افزایش فروش صحبت می‌کنیم',
    'ممنون که تا آخر این ویدیو همراه ما بودید',
  ],
  en: [
    'hello everyone and welcome back',
    'today I want to share a very important tip with you',
    'this product is made with the best quality at a fair price',
    'if you have not tried it yet you really should',
    'to order just send us a message',
    'shipping is free across the country',
    'why do most people keep making this simple mistake',
    'thank you for watching until the end',
  ],
  ar: [
    'مرحبا بكم جميعا',
    'اليوم أريد أن أشارككم نصيحة مهمة جدا',
    'هذا المنتج مصنوع بأفضل جودة وبسعر مناسب',
    'للطلب أرسلوا لنا رسالة',
    'الشحن مجاني إلى جميع المدن',
    'شكرا لمتابعتكم حتى النهاية',
  ],
};

/** Small fa→en / fa→ar / en→fa lexicon for the deterministic mock translator. */
export const MOCK_LEXICON: Record<string, Record<string, string>> = {
  'fa>en': {
    سلام: 'hello', به: 'to', همه: 'everyone', دوستان: 'friends', عزیز: 'dear', امروز: 'today', 'می‌خواهم': 'I want', یک: 'a', نکتهٔ: 'tip', خیلی: 'very',
    مهم: 'important', را: '', با: 'with', شما: 'you', در: 'in', این: 'this', محصول: 'product', بهترین: 'best', کیفیت: 'quality', و: 'and', قیمت: 'price',
    مناسب: 'fair', است: 'is', اگر: 'if', حتماً: 'definitely', برای: 'for', سفارش: 'order', ارسال: 'shipping', رایگان: 'free', چرا: 'why', مردم: 'people',
    اشتباه: 'mistake', ساده: 'simple', موفقیت: 'success', 'کسب‌وکار': 'business', کوچک: 'small', تخفیف: 'discount', ویژهٔ: 'special', نوروزی: 'Nowruz',
    فقط: 'only', تا: 'until', هفته: 'week', لطفاً: 'please', ما: 'we', هر: 'every', روز: 'day', ویدیو: 'video', ممنون: 'thanks', که: 'that', آخر: 'end',
    فروش: 'sales', قسمت: 'part', بعدی: 'next', کشور: 'country', سراسر: 'all over', صفحهٔ: 'page', پیام: 'message', تولید: 'made', شده: 'been',
  },
  'fa>ar': {
    سلام: 'مرحبا', همه: 'الجميع', دوستان: 'الأصدقاء', امروز: 'اليوم', محصول: 'المنتج', کیفیت: 'الجودة', قیمت: 'السعر', رایگان: 'مجاني', ارسال: 'الشحن',
    تخفیف: 'خصم', ممنون: 'شكرا', ویدیو: 'الفيديو', با: 'مع', و: 'و', در: 'في', این: 'هذا', برای: 'ل', فروش: 'المبيعات', سفارش: 'الطلب', بهترین: 'أفضل',
  },
  'en>fa': {
    hello: 'سلام', everyone: 'همه', welcome: 'خوش آمدید', today: 'امروز', product: 'محصول', quality: 'کیفیت', price: 'قیمت', free: 'رایگان', thank: 'ممنون',
    thanks: 'ممنون', you: 'شما', video: 'ویدیو', and: 'و', the: '', a: 'یک', is: 'است', this: 'این', best: 'بهترین', order: 'سفارش', shipping: 'ارسال',
    important: 'مهم', very: 'خیلی', tip: 'نکته', for: 'برای', with: 'با', to: 'به', why: 'چرا', people: 'مردم', mistake: 'اشتباه', simple: 'ساده',
  },
  'ar>fa': { مرحبا: 'سلام', اليوم: 'امروز', المنتج: 'محصول', شكرا: 'ممنون', مجاني: 'رایگان', الشحن: 'ارسال', السعر: 'قیمت', الجودة: 'کیفیت' },
  'en>ar': { hello: 'مرحبا', today: 'اليوم', product: 'المنتج', thanks: 'شكرا', free: 'مجاني', price: 'السعر' },
  'ar>en': { مرحبا: 'hello', اليوم: 'today', المنتج: 'product', شكرا: 'thanks', مجاني: 'free', السعر: 'price' },
};

const FA_TO_LATIN: Record<string, string> = {
  ا: 'a', آ: 'a', ب: 'b', پ: 'p', ت: 't', ث: 's', ج: 'j', چ: 'ch', ح: 'h', خ: 'kh', د: 'd', ذ: 'z', ر: 'r', ز: 'z', ژ: 'zh', س: 's', ش: 'sh',
  ص: 's', ض: 'z', ط: 't', ظ: 'z', ع: "'", غ: 'gh', ف: 'f', ق: 'gh', ک: 'k', گ: 'g', ل: 'l', م: 'm', ن: 'n', و: 'v', ه: 'h', ی: 'i', ئ: 'e', ء: "'", ة: 'h', ي: 'i', ك: 'k',
  '‌': '-', 'ٔ': 'ye',
};
const LATIN_TO_FA: Record<string, string> = {
  a: 'ا', b: 'ب', c: 'ک', d: 'د', e: 'ه', f: 'ف', g: 'گ', h: 'ه', i: 'ی', j: 'ج', k: 'ک', l: 'ل', m: 'م', n: 'ن', o: 'و', p: 'پ', q: 'ق', r: 'ر', s: 'س',
  t: 'ت', u: 'و', v: 'و', w: 'و', x: 'کس', y: 'ی', z: 'ز',
};

/** Rough transliteration used for words missing from the mock lexicon. */
export function transliterate(word: string, target: Language): string {
  if (target === 'en') return [...word].map((ch) => FA_TO_LATIN[ch] ?? ch).join('');
  return [...word.toLowerCase()].map((ch) => LATIN_TO_FA[ch] ?? ch).join('');
}
