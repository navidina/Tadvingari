import { DEFAULT_TEXT_STYLE, DEFAULT_TRANSFORM, emptyProjectDoc, type Aspect, type ProjectDoc } from '@tadvingari/shared';

/** A document exercising every clip kind, transitions, captions and a hidden track. */
export function fullDoc(aspect: Aspect = '9:16'): ProjectDoc {
  const doc = emptyProjectDoc(aspect);
  doc.duration = 10;
  doc.background = '#101018';
  doc.tracks = [
    {
      id: 'tv',
      kind: 'video',
      clips: [
        {
          id: 'v1',
          kind: 'video',
          assetId: 'asset-video',
          start: 0,
          duration: 6,
          mediaStart: 1,
          speed: 1,
          volume: 0.8,
          fit: 'cover',
          transform: { ...DEFAULT_TRANSFORM },
          transitionIn: { type: 'fade', duration: 0.5 },
        },
        {
          id: 'img1',
          kind: 'image',
          assetId: 'asset-image',
          start: 6,
          duration: 4,
          fit: 'contain',
          kenBurns: true,
          transform: { ...DEFAULT_TRANSFORM },
          transitionIn: { type: 'slide-left', duration: 0.4 },
          transitionOut: { type: 'wipe', duration: 0.4 },
        },
      ],
    },
    {
      id: 'tpip',
      kind: 'video',
      clips: [
        {
          id: 'pip',
          kind: 'video',
          assetId: 'asset-video',
          start: 2,
          duration: 3,
          mediaStart: 0,
          speed: 2,
          volume: 0,
          fit: 'cover',
          transform: { x: 75, y: 25, scale: 0.35, rotation: 4, opacity: 0.9 },
          transitionIn: { type: 'zoom', duration: 0.3 },
          transitionOut: { type: 'blur', duration: 0.3 },
        },
      ],
    },
    {
      id: 'tmusic',
      kind: 'audio',
      clips: [
        { id: 'm1', kind: 'audio', assetId: 'asset-music', start: 0, duration: 10, mediaStart: 3, speed: 1, volume: 0.3, fadeIn: 1, fadeOut: 2 },
      ],
    },
    {
      id: 'ttext',
      kind: 'text',
      clips: [
        {
          id: 'txt1',
          kind: 'text',
          text: 'سلام دنیا!\nتدوین‌گر',
          style: { ...DEFAULT_TEXT_STYLE, background: '#00000099', stroke: { color: '#000', width: 4 } },
          animation: 'pop',
          start: 0.5,
          duration: 3,
          transform: { x: 50, y: 30, scale: 1, rotation: 0, opacity: 1 },
          transitionOut: { type: 'slide-up', duration: 0.3 },
        },
        {
          id: 'txt2',
          kind: 'text',
          text: 'کلمه به کلمه با Shabnam',
          style: { ...DEFAULT_TEXT_STYLE, fontFamily: 'Shabnam', fontSize: 60 },
          animation: 'typewriter',
          start: 4,
          duration: 3,
          transform: { ...DEFAULT_TRANSFORM },
        },
      ],
    },
    {
      id: 'tmotion',
      kind: 'motion',
      clips: [{ id: 'mo1', kind: 'motion', templateId: 'motion.lower-third', params: {}, start: 6, duration: 3.5 }],
    },
    {
      id: 'thidden',
      kind: 'text',
      hidden: true,
      clips: [
        {
          id: 'secret',
          kind: 'text',
          text: 'HIDDEN-TEXT',
          style: { ...DEFAULT_TEXT_STYLE },
          animation: 'none',
          start: 0,
          duration: 2,
          transform: { ...DEFAULT_TRANSFORM },
        },
      ],
    },
  ];
  doc.captions = {
    styleId: 'caption.karaoke',
    position: 'bottom',
    fontScale: 1,
    enabled: true,
    segments: [
      {
        id: 's1',
        start: 0.2,
        end: 2.6,
        words: [
          { text: 'سلام', start: 0.2, end: 0.7 },
          { text: 'به', start: 0.8, end: 1.0 },
          { text: 'همه', start: 1.1, end: 1.6 },
          { text: 'دوستان', start: 1.7, end: 2.6 },
        ],
      },
      {
        id: 's2',
        start: 5.5,
        end: 7.5,
        words: [
          { text: 'این', start: 5.5, end: 6.0 },
          { text: 'یک', start: 6.1, end: 6.5 },
          { text: 'آزمایش', start: 6.6, end: 7.5 },
        ],
      },
    ],
  };
  return doc;
}

export const ASSETS = {
  'asset-video': { kind: 'file' as const, path: '/media/video.mp4', mime: 'video/mp4' },
  'asset-image': { kind: 'file' as const, path: '/media/photo.jpg', mime: 'image/jpeg' },
  'asset-music': { kind: 'url' as const, url: 'https://storage.example.ir/music.mp3', mime: 'audio/mpeg' },
};

export function resolveTestAsset(id: string) {
  const a = (ASSETS as Record<string, (typeof ASSETS)[keyof typeof ASSETS]>)[id];
  if (!a) throw new Error(`unknown asset ${id}`);
  return a;
}
