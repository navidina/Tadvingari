import { ZWNJ, toPersianDigits, type Language } from '@tadvingari/shared';
import type { LlmInput, LlmProvider, LlmResult, LlmTask } from '../../types';
import { estimateTokens } from '../../util';
import { normalizePersian } from '../../text/persian';
import type { TemplateCatalogEntry } from '../../prompts/catalog';
import type { DirectorAssetRef, DirectorPlan, MusicMood } from '../../prompts/director';
import type { VideoScript } from '../../prompts/text-to-video';
import { heuristicHighlights, parseTranscriptLines } from '../../prompts/highlights';
import { fallbackCoverDesign, type CoverPromptInput } from '../../prompts/cover';
import { readEmbeddedInput } from '../../prompts/structured';
import type { ProductInfo } from '../../product/types';
import { MOCK_LEXICON, transliterate } from './corpus';

/**
 * Deterministic offline LLM. Structured prompts from `./prompts` embed their input as JSON;
 * the mock reads it and returns a schema-valid answer derived from that input (template picks by
 * keywords, scripts from product data, heuristic highlights, lexicon translation, rule-based
 * spelling fixes). Free-form prompts get a short Persian reply.
 */
export class MockLlmProvider implements LlmProvider {
  readonly name = 'mock';

  async complete(input: LlmInput): Promise<LlmResult> {
    const lastUser = [...input.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const firstUser = input.messages.find((m) => m.role === 'user')?.content ?? '';
    const data = readEmbeddedInput(firstUser);
    const task: LlmTask = input.task ?? 'generic';
    let text: string;
    switch (task) {
      case 'director':
        text = JSON.stringify(mockDirector(data as MockDirectorInput));
        break;
      case 'text_to_video':
        text = JSON.stringify(mockScript(data as MockScriptInput));
        break;
      case 'highlights':
        text = JSON.stringify(mockHighlights(firstUser, data as MockHighlightsInput));
        break;
      case 'translate':
        text = JSON.stringify(mockTranslate(data as MockTranslateInput));
        break;
      case 'spelling':
        text = JSON.stringify(mockSpelling(data as MockSpellingInput));
        break;
      case 'cover':
        text = JSON.stringify(fallbackCoverDesign(data as CoverPromptInput));
        break;
      default:
        text = input.json ? JSON.stringify({ answer: `پاسخ آزمایشی برای: ${lastUser.slice(0, 80)}` }) : `پاسخ آزمایشی: ${lastUser.slice(0, 200)}`;
    }
    const inputTokens = estimateTokens((input.system ?? '') + input.messages.map((m) => m.content).join('\n'));
    return { text, usage: { inputTokens, outputTokens: estimateTokens(text) }, model: 'mock', provider: this.name, costUsd: 0 };
  }
}

// ---------------------------------------------------------------- director

interface MockDirectorInput {
  brief: string;
  targetDurationSec: number;
  catalog: TemplateCatalogEntry[];
  assets?: DirectorAssetRef[];
}

const KEYWORDS: { words: string[]; category?: string; occasion?: string; mood: MusicMood }[] = [
  { words: ['نوروز', 'عید', 'بهار', 'سال نو'], occasion: 'nowruz', category: 'occasion', mood: 'happy' },
  { words: ['یلدا', 'انار', 'هندوانه'], occasion: 'yalda', category: 'occasion', mood: 'calm' },
  { words: ['بلک', 'جمعه سیاه'], occasion: 'black_friday', category: 'shop', mood: 'energetic' },
  { words: ['مدرسه', 'مدارس', 'مهر'], occasion: 'school_reopening', category: 'occasion', mood: 'inspiring' },
  { words: ['تخفیف', 'فروش', 'حراج', 'قیمت', 'محصول', 'فروشگاه', 'خرید'], category: 'shop', mood: 'energetic' },
  { words: ['آموزش', 'یاد', 'دوره', 'کلاس', 'نکته'], category: 'education', mood: 'focus' },
  { words: ['شرکت', 'خدمات', 'برند', 'کسب'], category: 'business', mood: 'inspiring' },
];

function words(text: string, n: number): string {
  return text.split(/\s+/).filter(Boolean).slice(0, n).join(' ');
}

function fillParams(entry: TemplateCatalogEntry, texts: string[], imageId: string | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  let ti = 0;
  for (const p of entry.params) {
    if ((p.type === 'text' || p.type === 'textarea') && ti < texts.length) {
      const t = texts[ti++]!;
      out[p.key] = p.maxLength ? t.slice(0, p.maxLength) : t;
    } else if (p.type === 'image' && imageId) out[p.key] = imageId;
    else out[p.key] = p.default;
  }
  return out;
}

function mockDirector(input: MockDirectorInput): DirectorPlan {
  const brief = normalizePersian(input.brief ?? '');
  const match = KEYWORDS.find((k) => k.words.some((w) => brief.includes(w)));
  const catalog = input.catalog ?? [];
  const scenesPool = catalog.filter((c) => c.kind === 'scene');
  const preferred = scenesPool.filter((c) => (match?.occasion ? c.occasion === match.occasion : match?.category ? c.category === match.category : true));
  const pool = preferred.length ? preferred : scenesPool;
  const motion = catalog.filter((c) => c.kind === 'motion');
  const motionPick = motion.find((c) => (match?.category ? c.category === match.category : true)) ?? motion[0];
  const caption = catalog.find((c) => c.kind === 'caption');
  const image = input.assets?.find((a) => a.kind === 'image' || a.kind === 'logo');
  const target = input.targetDurationSec || 15;
  const sentences = brief.split(/[.!؟?،\n]+/).map((s) => s.trim()).filter(Boolean);
  const title = words(sentences[0] ?? brief, 6) || 'ویدیوی من';
  const subtitle = words(sentences[1] ?? brief.split(/\s+/).slice(6).join(' '), 8) || 'همین حالا ببینید';

  const scenes: DirectorPlan['scenes'] = [];
  const n = pool.length ? Math.max(1, Math.min(pool.length, Math.round(target / 8), 4)) : 0;
  for (let i = 0; i < n; i++) {
    const entry = pool[i]!;
    scenes.push({ templateId: entry.id, start: (target / n) * i, duration: target / n, params: fillParams(entry, i === 0 ? [title, subtitle] : [subtitle, title], image?.id), assetId: null, transitionIn: i === 0 ? 'none' : 'fade' });
  }
  if (motionPick) {
    scenes.push({ templateId: motionPick.id, start: n ? 0.5 : 0, duration: n ? Math.min(target - 0.5, Math.max(2, target / 3)) : target, params: fillParams(motionPick, [title, subtitle], image?.id), assetId: null, transitionIn: null });
  }
  if (!scenes.length && catalog[0]) scenes.push({ templateId: catalog[0].id, start: 0, duration: target, params: {}, assetId: null, transitionIn: null });
  return {
    title,
    summaryFa: `ویدیوی ${toPersianDigits(Math.round(target))} ثانیه‌ای بر اساس توضیحات شما: ${words(brief, 12)}`,
    background: '#111827',
    scenes,
    captionStyleId: caption?.id ?? null,
    musicMood: match?.mood ?? 'happy',
    voiceover: brief.length > 0 ? words(brief, Math.round(target * 2.2)) : null,
  };
}

// ---------------------------------------------------------------- text to video

interface MockScriptInput {
  prompt: string | null;
  product: (Pick<ProductInfo, 'title' | 'images'> & { description?: string | null; price?: ProductInfo['price'] | null }) | null;
  targetDurationSec: number;
  catalog: TemplateCatalogEntry[];
}

function formatPrice(price: ProductInfo['price'] | null | undefined): string | null {
  if (!price) return null;
  const unit = price.currency === 'IRT' ? 'تومان' : price.currency === 'IRR' ? 'ریال' : price.currency;
  return `${toPersianDigits(Math.round(price.amount).toLocaleString('en-US').replace(/,/g, '٬'))} ${unit}`;
}

function mockScript(input: MockScriptInput): VideoScript {
  const product = input.product;
  const subject = normalizePersian(product?.title ?? words(input.prompt ?? '', 6) ?? 'محصول ما');
  const facts = normalizePersian(product?.description ?? input.prompt ?? '')
    .split(/[.!؟?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).length >= 3)
    .slice(0, 2);
  const price = formatPrice(product?.price);
  const catalog = input.catalog ?? [];
  const scene = catalog.filter((c) => c.kind === 'scene' || c.kind === 'motion');
  const pick = (i: number) => scene.length ? scene[i % scene.length]!.id : null;
  const images = product?.images.length ?? 0;
  const lines: { voiceover: string; onScreenText: string }[] = [
    { voiceover: `دنبال ${words(subject, 5)} هستی؟`, onScreenText: words(subject, 5) },
    ...facts.map((f) => ({ voiceover: words(f, 18), onScreenText: words(f, 5) })),
    ...(price ? [{ voiceover: `فقط با قیمت ${price}`, onScreenText: price }] : []),
    { voiceover: 'همین حالا سفارش بده؛ لینک در بیو', onScreenText: 'همین حالا سفارش بده' },
  ];
  const per = Math.max(2, (input.targetDurationSec || 20) / lines.length);
  return {
    title: words(subject, 8) || 'ویدیوی محصول',
    hook: lines[0]!.voiceover,
    scenes: lines.map((l, i) => ({ ...l, templateId: pick(i), durationSec: per, imageIndex: images ? i % images : null, params: {} })),
    cta: 'همین حالا سفارش بده',
    captionStyleId: catalog.find((c) => c.kind === 'caption')?.id ?? null,
    musicMood: 'energetic',
    hashtags: ['خرید_آنلاین', words(subject, 2).replace(/\s+/g, '_')].filter(Boolean),
  };
}

// ---------------------------------------------------------------- highlights / translate / spelling

interface MockHighlightsInput {
  count: number;
  targetDurationSec: number;
  minDurationSec: number;
  maxDurationSec: number;
  durationSec: number;
}

function mockHighlights(userText: string, input: MockHighlightsInput) {
  const segments = parseTranscriptLines(userText);
  const clips = heuristicHighlights({ segments, ...input });
  return { clips };
}

interface MockTranslateInput {
  source: Language;
  target: Language;
  texts: string[];
}

function translateWord(word: string, lex: Record<string, string>, target: Language): string {
  const m = /^([«(]*)(.*?)([.,،؛;:!?؟»)]*)$/u.exec(word)!;
  const core = m[2]!;
  const key = target === 'fa' ? core.toLowerCase() : core;
  const hit = lex[key];
  const translated = hit !== undefined ? hit : transliterate(core, target);
  let tail = m[3]!;
  if (target === 'fa') tail = tail.replace(/,/g, '،').replace(/\?/g, '؟');
  else tail = tail.replace(/،/g, ',').replace(/؟/g, '?');
  return translated ? `${translated}${tail}` : tail;
}

function mockTranslate(input: MockTranslateInput) {
  const lex = MOCK_LEXICON[`${input.source}>${input.target}`] ?? {};
  return {
    translations: input.texts.map((t, i) => ({
      i,
      text: t
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => translateWord(w, lex, input.target))
        .filter(Boolean)
        .join(' ')
        .trim() || t,
    })),
  };
}

interface MockSpellingInput {
  words: { i: number; t: string }[];
}

const COMMON_FIXES: Record<string, string> = {
  مرصی: 'مرسی',
  اینستگرام: 'اینستاگرام',
  خاهش: 'خواهش',
  خاستم: 'خواستم',
  میخوام: `می${ZWNJ}خوام`,
  نمیدونم: `نمی${ZWNJ}دونم`,
  میشه: `می${ZWNJ}شه`,
  نمیشه: `نمی${ZWNJ}شه`,
};

function mockSpelling(input: MockSpellingInput) {
  const corrections: { i: number; text: string }[] = [];
  for (const w of input.words ?? []) {
    const m = /^(.*?)([.,،؛:!؟»]*)$/u.exec(w.t)!;
    const core = m[1]!;
    const norm = normalizePersian(core);
    let fixed = COMMON_FIXES[norm] ?? norm;
    if (/^(ن?می)[آ-ی]{2,}(م|ی|د|یم|ید|ند|ه)$/.test(fixed) && !fixed.includes(ZWNJ)) fixed = fixed.replace(/^(ن?می)/, `$1${ZWNJ}`);
    if (fixed !== core) corrections.push({ i: w.i, text: `${fixed}${m[2]}` });
  }
  return { corrections };
}
