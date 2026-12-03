import type { TemplateDef } from '../types';
import { countdownMotion } from './countdown';
import { ctaMotion } from './cta';
import { discountMotion } from './discount';
import { followMotion } from './follow';
import { listMotion } from './list';
import { logoMotion } from './logo';
import { lowerThirdMotion } from './lower-third';
import { priceMotion } from './price';
import { quoteMotion } from './quote';
import { titleMotion } from './title';

export {
  countdownMotion,
  ctaMotion,
  discountMotion,
  followMotion,
  listMotion,
  logoMotion,
  lowerThirdMotion,
  priceMotion,
  quoteMotion,
  titleMotion,
};

/** Motion-text blocks (title, price, call-to-action…). One file per template, listed here. */
export const motionTemplates: TemplateDef[] = [
  titleMotion,
  priceMotion,
  ctaMotion,
  lowerThirdMotion,
  discountMotion,
  countdownMotion,
  listMotion,
  quoteMotion,
  logoMotion,
  followMotion,
];
