import type { TemplateDef } from '../types';
import { bounceCaption } from './bounce';
import { boxCaption } from './box';
import { classicCaption } from './classic';
import { cleanCaption } from './clean';
import { gradientCaption } from './gradient';
import { karaokeCaption } from './karaoke';
import { neonCaption } from './neon';
import { outlineCaption } from './outline';
import { popCaption } from './pop';
import { typewriterCaption } from './typewriter';

export {
  bounceCaption,
  boxCaption,
  classicCaption,
  cleanCaption,
  gradientCaption,
  karaokeCaption,
  neonCaption,
  outlineCaption,
  popCaption,
  typewriterCaption,
};

/** Animated caption styles. Each template lives in its own file in this folder and is listed here. */
export const captionTemplates: TemplateDef[] = [
  karaokeCaption,
  popCaption,
  bounceCaption,
  boxCaption,
  typewriterCaption,
  neonCaption,
  gradientCaption,
  outlineCaption,
  classicCaption,
  cleanCaption,
];
