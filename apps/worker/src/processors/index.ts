import type { ProcessorRegistry } from '../types';
import { processRender } from './render';
import { processTranscribe } from './transcribe';
import { processSilenceCut } from './silence_cut';
import { processTts } from './tts';
import { processDirector } from './director';
import { processTextToVideo } from './text_to_video';
import { processLongToShorts } from './long_to_shorts';
import { processTranslate } from './translate';
import { processDub } from './dub';
import { processImageGen } from './image_gen';
import { processVideoGen } from './video_gen';
import { processBgRemove } from './bg_remove';
import { processCover } from './cover';

/** Job type → processor. Every JobType must be present (enforced by the type). */
export const processors: ProcessorRegistry = {
  render: processRender,
  transcribe: processTranscribe,
  silence_cut: processSilenceCut,
  tts: processTts,
  director: processDirector,
  text_to_video: processTextToVideo,
  long_to_shorts: processLongToShorts,
  translate: processTranslate,
  dub: processDub,
  image_gen: processImageGen,
  video_gen: processVideoGen,
  bg_remove: processBgRemove,
  cover: processCover,
};
