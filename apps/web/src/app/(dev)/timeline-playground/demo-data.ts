import { DEFAULT_TEXT_STYLE, DEFAULT_TRANSFORM, toPersianDigits, type ProjectDoc, type TemplateMeta } from '@tadvingari/shared';
import type { TimelineAsset } from '@/lib/timeline';

/** Inline SVG thumbnail (no network): a gradient with a simple shape. */
function thumb(from: string, to: string, shape: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="40" viewBox="0 0 64 40"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="64" height="40" fill="url(#g)"/>${shape}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export const DEMO_ASSETS: TimelineAsset[] = [
  {
    id: 'asset-interview',
    kind: 'video',
    nameFa: 'مصاحبهٔ فروشگاه',
    duration: 24,
    thumbnailUrl: thumb('#3c148f', '#9375ff', '<circle cx="32" cy="17" r="7" fill="#fff" fill-opacity=".75"/><rect x="20" y="26" width="24" height="12" rx="6" fill="#fff" fill-opacity=".6"/>'),
  },
  {
    id: 'asset-broll',
    kind: 'video',
    nameFa: 'نمای خیابان',
    duration: 9.5,
    thumbnailUrl: thumb('#0c4a6e', '#38bdf8', '<path d="M0 40 L20 18 L34 30 L46 14 L64 40Z" fill="#fff" fill-opacity=".55"/>'),
  },
  { id: 'asset-logo', kind: 'image', nameFa: 'لوگوی برند', thumbnailUrl: thumb('#92350e', '#fbab23', '<circle cx="32" cy="20" r="11" fill="none" stroke="#fff" stroke-width="4"/>') },
  { id: 'asset-product', kind: 'image', nameFa: 'عکس محصول', thumbnailUrl: thumb('#831843', '#f472b6', '<rect x="22" y="9" width="20" height="22" rx="4" fill="#fff" fill-opacity=".7"/>') },
  { id: 'asset-music', kind: 'audio', nameFa: 'موسیقی شاد', duration: 40 },
  { id: 'asset-voice', kind: 'audio', nameFa: 'صداگذاری راوی', duration: 12 },
];

export function demoDoc(motion: TemplateMeta | undefined, stress = false): ProjectDoc {
  const t = { ...DEFAULT_TRANSFORM };
  const tracks: ProjectDoc['tracks'] = [
    {
      id: 'trk-audio',
      kind: 'audio',
      clips: [{ id: 'clip-music', kind: 'audio', assetId: 'asset-music', start: 0, duration: 16, mediaStart: 0, speed: 1, volume: 0.6, fadeIn: 1, fadeOut: 2 }],
    },
    {
      id: 'trk-video',
      kind: 'video',
      clips: [
        { id: 'clip-interview', kind: 'video', assetId: 'asset-interview', start: 0, duration: 8, mediaStart: 2, speed: 1, volume: 1, fit: 'cover', transform: t },
        {
          id: 'clip-broll',
          kind: 'video',
          assetId: 'asset-broll',
          start: 8,
          duration: 5,
          mediaStart: 0,
          speed: 1,
          volume: 0.4,
          fit: 'cover',
          transform: t,
          transitionIn: { type: 'fade', duration: 0.5 },
        },
      ],
    },
    {
      id: 'trk-image',
      kind: 'image',
      clips: [{ id: 'clip-logo', kind: 'image', assetId: 'asset-logo', start: 2, duration: 4, fit: 'contain', transform: { ...t, y: 18, scale: 0.4 } }],
    },
    {
      id: 'trk-text',
      kind: 'text',
      clips: [
        {
          id: 'clip-title',
          kind: 'text',
          text: 'تخفیف ویژهٔ نوروز',
          start: 1,
          duration: 4,
          style: { ...DEFAULT_TEXT_STYLE, fontSize: 84, color: '#ffffff', background: '#6522f2' },
          animation: 'pop',
          transform: { ...t, y: 70 },
        },
      ],
    },
  ];
  if (motion) {
    tracks.push({
      id: 'trk-motion',
      kind: 'motion',
      clips: [
        {
          id: 'clip-motion',
          kind: 'motion',
          templateId: motion.id,
          start: 9,
          duration: Math.min(4, motion.defaultDuration),
          params: Object.fromEntries(motion.params.map((p) => [p.key, p.default])),
        },
      ],
    });
  }
  if (stress) {
    tracks.push({
      id: 'trk-stress',
      kind: 'text',
      clips: Array.from({ length: 400 }, (_, i) => ({
        id: `stress-${i}`,
        kind: 'text' as const,
        text: `بخش ${toPersianDigits(i + 1)}`,
        start: i * 1.5,
        duration: 1.4,
        style: { ...DEFAULT_TEXT_STYLE },
        animation: 'fade',
        transform: { ...t },
      })),
    });
  }
  return {
    schemaVersion: 1,
    aspect: '9:16',
    fps: 30,
    duration: stress ? 599.9 : 16,
    background: '#000000',
    tracks,
    captions: {
      styleId: 'caption.karaoke-pop',
      position: 'bottom',
      fontScale: 1,
      enabled: true,
      segments: [
        { id: 'seg-1', start: 0.4, end: 2.6, words: [{ text: 'سلام', start: 0.4, end: 0.9 }, { text: 'به', start: 0.9, end: 1.2 }, { text: 'فروشگاه', start: 1.2, end: 1.9 }, { text: 'ما', start: 1.9, end: 2.6 }] },
        { id: 'seg-2', start: 2.9, end: 5.2, words: [{ text: 'امروز', start: 2.9, end: 3.5 }, { text: 'تخفیف', start: 3.5, end: 4.2 }, { text: 'داریم', start: 4.2, end: 5.2 }] },
        { id: 'seg-3', start: 5.6, end: 7.8, words: [{ text: 'همین', start: 5.6, end: 6.2 }, { text: 'حالا', start: 6.2, end: 6.9 }, { text: 'سر', start: 6.9, end: 7.2 }, { text: 'بزنید', start: 7.2, end: 7.8 }] },
      ],
    },
  };
}
