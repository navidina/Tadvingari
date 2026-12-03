import { eduLessonTitle } from './education/lesson-title';
import { eduQuiz } from './education/quiz';
import { eduStepList } from './education/step-list';
import { eduTipCard } from './education/tip-card';
import { generalAnnouncement } from './general/announcement';
import { generalIntro } from './general/intro';
import { generalOutro } from './general/outro';
import { generalQuote } from './general/quote';
import type { SceneDef } from './kit/scene';
import { nowruzBusinessGreeting } from './nowruz/business-greeting';
import { nowruzHaftsinGreeting } from './nowruz/haftsin-greeting';
import { nowruzSale } from './nowruz/sale';
import { nowruzSpringBlossom } from './nowruz/spring-blossom';
import { nowruzTahvilCountdown } from './nowruz/tahvil-countdown';
import { blackFridayDeal } from './seasonal/black-friday-deal';
import { blackFridayMega } from './seasonal/black-friday-mega';
import { eidFitrGreeting } from './seasonal/eid-fitr-greeting';
import { ramadanGreeting } from './seasonal/ramadan-greeting';
import { schoolBackToSchool } from './seasonal/school-back-to-school';
import { schoolMehrGreeting } from './seasonal/school-mehr-greeting';
import { yaldaGreeting } from './seasonal/yalda-greeting';
import { yaldaSale } from './seasonal/yalda-sale';
import { shopDiscountCode } from './shop/discount-code';
import { shopNewArrival } from './shop/new-arrival';
import { shopPriceDrop } from './shop/price-drop';
import { shopProductShowcase } from './shop/product-showcase';
import { shopUnboxingIntro } from './shop/unboxing-intro';

export type { SceneDef, SceneInfo } from './kit/scene';

/** Full-frame occasion/seasonal/category scenes. One file per template, listed here. */
export const sceneTemplates: SceneDef[] = [
  // Nowruz
  nowruzHaftsinGreeting,
  nowruzSale,
  nowruzBusinessGreeting,
  nowruzTahvilCountdown,
  nowruzSpringBlossom,
  // Seasonal
  yaldaGreeting,
  yaldaSale,
  blackFridayMega,
  blackFridayDeal,
  schoolBackToSchool,
  schoolMehrGreeting,
  ramadanGreeting,
  eidFitrGreeting,
  // Shop
  shopProductShowcase,
  shopNewArrival,
  shopPriceDrop,
  shopUnboxingIntro,
  shopDiscountCode,
  // Education
  eduLessonTitle,
  eduTipCard,
  eduStepList,
  eduQuiz,
  // General
  generalIntro,
  generalOutro,
  generalQuote,
  generalAnnouncement,
];
