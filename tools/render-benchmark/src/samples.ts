/*
 * Sample compositions for the render benchmark. Each sample is a realistic product scenario
 * (reel with captions, shop promo, Nowruz greeting, slideshow, lesson) built only from built-in
 * templates and synthetic media, so the benchmark runs offline and is reproducible.
 */
import { benchmarkDoc } from '@tadvingari/renderer';
import {
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  emptyProjectDoc,
  type Aspect,
  type CaptionSegment,
  type Clip,
  type ProjectDoc,
  type Track,
} from '@tadvingari/shared';

export const SAMPLE_KINDS = ['talking-head', 'shop-promo', 'nowruz-greeting', 'slideshow', 'lesson'] as const;
export type SampleKind = (typeof SAMPLE_KINDS)[number];

export const SAMPLE_LABELS_FA: Record<SampleKind, string> = {
  'talking-head': 'ریلز گفتاری با زیرنویس کارائوکه',
  'shop-promo': 'تبلیغ محصول با برچسب قیمت و فراخوان',
  'nowruz-greeting': 'تبریک نوروزی (صحنهٔ متحرک تمام‌صفحه)',
  slideshow: 'اسلایدشوی تصویری با کن‌برنز',
  lesson: 'ویدیوی آموزشی با عنوان درس و زیرنویس',
};

/** Synthetic asset ids every sample may reference (resolved by the runner). */
export const SAMPLE_ASSETS = {
  video: 'bench-video',
  image1: 'bench-image-1',
  image2: 'bench-image-2',
  image3: 'bench-image-3',
} as const;

const PHRASE = 'امروز سه نکتهٔ کاربردی برای فروش بیشتر در اینستاگرام را با هم مرور می‌کنیم و قیمت‌های ویژهٔ نوروز را می‌بینیم'.split(' ');

/** Word-timed Persian captions covering `[from, to)` (≈ 2 words per second, 3–4 words per segment). */
export function sampleCaptions(from: number, to: number, wordsPerSegment = 4): CaptionSegment[] {
  const segs: CaptionSegment[] = [];
  let t = from + 0.2;
  let i = 0;
  while (t < to - 0.8) {
    const words = [];
    const start = t;
    for (let k = 0; k < wordsPerSegment && t < to - 0.4; k++) {
      words.push({ text: PHRASE[i++ % PHRASE.length]!, start: round(t), end: round(t + 0.42) });
      t += 0.5;
    }
    segs.push({ id: `c${segs.length + 1}`, start: round(start), end: words[words.length - 1]!.end, words });
    t += 0.25;
  }
  return segs;
}

function round(x: number): number {
  return Math.round(x * 100) / 100;
}

function videoClip(id: string, start: number, duration: number): Clip {
  return {
    id,
    kind: 'video',
    assetId: SAMPLE_ASSETS.video,
    start,
    duration,
    mediaStart: 0,
    speed: 1,
    volume: 1,
    fit: 'cover',
    transform: { ...DEFAULT_TRANSFORM },
  };
}

function motionClip(id: string, templateId: string, start: number, duration: number, params: Record<string, string | number | boolean> = {}): Clip {
  return { id, kind: 'motion', templateId, start, duration, params };
}

function track(id: string, kind: Track['kind'], clips: Clip[]): Track {
  return { id, kind, clips };
}

function shopPromo(aspect: Aspect, d: number): ProjectDoc {
  const doc = emptyProjectDoc(aspect);
  doc.duration = d;
  doc.tracks = [
    track('v', 'video', [videoClip('v1', 0, d)]),
    track('m', 'motion', [
      motionClip('price', 'motion.price-tag', 0.5, Math.min(5, d - 0.5), { productName: 'کیف چرم دست‌دوز', oldPrice: '۲٬۴۰۰٬۰۰۰', newPrice: '۱٬۹۹۰٬۰۰۰' }),
      motionClip('cta', 'motion.cta', Math.max(0, d - 4), Math.min(4, d), { text: 'همین حالا سفارش دهید' }),
    ]),
  ];
  doc.captions = { styleId: 'caption.pop', position: 'bottom', fontScale: 1, enabled: true, segments: sampleCaptions(0, d) };
  return doc;
}

function nowruzGreeting(aspect: Aspect, d: number): ProjectDoc {
  const doc = emptyProjectDoc(aspect);
  doc.duration = d;
  doc.background = '#0b3d2e';
  doc.tracks = [
    track('scene', 'motion', [
      motionClip('greet', 'scene.nowruz-haftsin-greeting', 0, Math.min(7, d), { title: 'نوروزتان پیروز', sender: 'فروشگاه نمونه' }),
      ...(d > 7 ? [motionClip('blossom', 'scene.nowruz-spring-blossom', 7, d - 7, { title: 'سال نو مبارک' })] : []),
    ]),
  ];
  return doc;
}

function slideshow(aspect: Aspect, d: number): ProjectDoc {
  const doc = emptyProjectDoc(aspect);
  doc.duration = d;
  const ids = [SAMPLE_ASSETS.image1, SAMPLE_ASSETS.image2, SAMPLE_ASSETS.image3];
  const per = d / ids.length;
  doc.tracks = [
    track(
      'img',
      'image',
      ids.map((assetId, i) => ({
        id: `img${i + 1}`,
        kind: 'image' as const,
        assetId,
        start: round(i * per),
        duration: round(per),
        fit: 'cover' as const,
        transform: { ...DEFAULT_TRANSFORM },
        kenBurns: true,
        transitionIn: { type: i === 0 ? ('fade' as const) : ('slide-left' as const), duration: 0.5 },
      })),
    ),
    track('t', 'text', [
      {
        id: 'title',
        kind: 'text',
        text: 'مجموعهٔ بهاره',
        style: { ...DEFAULT_TEXT_STYLE, background: '#0f172acc' },
        animation: 'fade',
        start: 0.3,
        duration: Math.min(4, d - 0.3),
        transform: { ...DEFAULT_TRANSFORM, y: 20 },
      },
    ]),
  ];
  doc.captions = { styleId: 'caption.box', position: 'bottom', fontScale: 1, enabled: true, segments: sampleCaptions(0, d, 3) };
  return doc;
}

function lesson(aspect: Aspect, d: number): ProjectDoc {
  const doc = emptyProjectDoc(aspect);
  doc.duration = d;
  const intro = Math.min(4, d / 3);
  doc.tracks = [
    track('v', 'video', [videoClip('v1', intro, d - intro)]),
    track('scene', 'motion', [
      motionClip('title', 'scene.edu-lesson-title', 0, intro, { title: 'درس اول: کار با تایم‌لاین', teacher: 'مدرس نمونه' }),
      motionClip('lt', 'motion.lower-third', intro + 0.5, Math.min(5, d - intro - 0.5), { name: 'سارا محمدی', role: 'مدرس تدوین' }),
    ]),
  ];
  doc.captions = { styleId: 'caption.typewriter', position: 'bottom', fontScale: 1, enabled: true, segments: sampleCaptions(intro, d) };
  return doc;
}

/** Build the document for a sample kind. */
export function sampleDoc(kind: SampleKind, aspect: Aspect, durationSec: number): ProjectDoc {
  if (!(durationSec >= 3)) throw new RangeError(`sample duration must be >= 3 s, got ${durationSec}`);
  switch (kind) {
    case 'talking-head':
      return benchmarkDoc(aspect, durationSec);
    case 'shop-promo':
      return shopPromo(aspect, durationSec);
    case 'nowruz-greeting':
      return nowruzGreeting(aspect, durationSec);
    case 'slideshow':
      return slideshow(aspect, durationSec);
    case 'lesson':
      return lesson(aspect, durationSec);
  }
}

/** The first `n` samples, cycling through every kind (n = 10 → each kind twice). */
export function pickSamples(n: number): SampleKind[] {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`sample count must be a positive integer, got ${n}`);
  return Array.from({ length: n }, (_, i) => SAMPLE_KINDS[i % SAMPLE_KINDS.length]!);
}
