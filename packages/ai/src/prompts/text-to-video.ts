import { z } from 'zod';
import type { Aspect } from '@tadvingari/shared';
import type { LlmProvider } from '../types';
import type { ProductInfo } from '../product/types';
import { clamp, round } from '../util';
import { coerceParams, type TemplateCatalogEntry } from './catalog';
import { MUSIC_MOODS } from './director';
import { embedInput, runStructured, type StructuredResult } from './structured';

/** Persian narration speed used to fit voice-over to scene length (words per second). */
export const PERSIAN_WORDS_PER_SEC = 2.5;

export interface TextToVideoPromptInput {
  /** Persian description of the video (optional when a product is given). */
  prompt?: string;
  product?: ProductInfo;
  aspect: Aspect;
  targetDurationSec: number;
  catalog: TemplateCatalogEntry[];
}

export const scriptSceneSchema = z.object({
  voiceover: z.string().trim().min(1).max(600),
  onScreenText: z.string().trim().max(120).default(''),
  templateId: z.string().nullish(),
  durationSec: z.number().positive().max(60),
  imageIndex: z.number().int().min(0).nullish(),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
});

export const videoScriptSchema = z.object({
  title: z.string().trim().min(1).max(120),
  hook: z.string().trim().max(200).default(''),
  scenes: z.array(scriptSceneSchema).min(1).max(20),
  cta: z.string().trim().max(200).default(''),
  captionStyleId: z.string().nullish(),
  musicMood: z.enum(MUSIC_MOODS).nullish(),
  hashtags: z.array(z.string().max(60)).max(15).default([]),
});
export type VideoScript = z.output<typeof videoScriptSchema>;
export type ScriptScene = z.output<typeof scriptSceneSchema>;

const SYSTEM = `You write scripts for short vertical Persian (Farsi) marketing and social videos (Instagram reels).
Given a description and/or product data, write a script and pick templates from the catalog.
Reply with ONE JSON object only:
{"title": string, "hook": string, "scenes": [{"voiceover": string, "onScreenText": string, "templateId": string|null, "durationSec": number, "imageIndex": number|null, "params": {}}],
 "cta": string, "captionStyleId": string|null, "musicMood": "happy"|"calm"|"energetic"|"focus"|"inspiring"|"epic"|null, "hashtags": string[]}
Rules:
- All text is natural, fluent Persian; prices and numbers in Persian digits; never invent product facts that are not in the input.
- The first scene is a strong hook (≤ 3 s); the last scene is a call to action.
- Each scene's voiceover must be speakable within durationSec (about 2.5 Persian words per second). The sum of durationSec ≈ the target duration.
- onScreenText is a short headline (≤ 6 words). imageIndex refers to product.images (0-based) or null.
- templateId must be a catalog id of kind "scene" or "motion" (or null); captionStyleId must be a catalog id of kind "caption" (or null).
- hashtags are Persian, without spaces (use _), at most 8.`;

export function buildTextToVideoPrompt(input: TextToVideoPromptInput): { system: string; user: string } {
  const user = `Write the video script. Target duration: ${input.targetDurationSec} s, aspect ${input.aspect}.
${input.prompt ? `Description (Persian): ${input.prompt}\n` : ''}${input.product ? `Product: ${input.product.title}\n` : ''}${embedInput({
    prompt: input.prompt ?? null,
    product: input.product
      ? {
          title: input.product.title,
          description: input.product.description?.slice(0, 1500) ?? null,
          price: input.product.price ?? null,
          brand: input.product.brand ?? null,
          images: input.product.images.slice(0, 8),
          siteName: input.product.siteName ?? null,
        }
      : null,
    aspect: input.aspect,
    targetDurationSec: input.targetDurationSec,
    catalog: input.catalog,
  })}`;
  return { system: SYSTEM, user };
}

export interface SanitizedScript {
  script: VideoScript;
  durationSec: number;
  warnings: string[];
}

/** Narration time of a Persian text at PERSIAN_WORDS_PER_SEC (+ breathing room). */
export function speakingTimeSec(text: string): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return words / PERSIAN_WORDS_PER_SEC + 0.4;
}

/**
 * Validate a script against the catalog and product: templates must exist with a suitable
 * kind, image indexes must exist, every scene is long enough for its voice-over, and the total
 * is scaled toward the target duration (never below the speaking time).
 */
export function sanitizeVideoScript(script: VideoScript, input: Pick<TextToVideoPromptInput, 'catalog' | 'product' | 'targetDurationSec'>): SanitizedScript {
  const warnings: string[] = [];
  const byId = new Map(input.catalog.map((c) => [c.id, c]));
  const imageCount = input.product?.images.length ?? 0;
  let captionStyleId = script.captionStyleId ?? null;
  if (captionStyleId && byId.get(captionStyleId)?.kind !== 'caption') {
    warnings.push(`unknown caption style ${captionStyleId}`);
    captionStyleId = null;
  }
  let scenes = script.scenes.map((s) => {
    const entry = s.templateId ? byId.get(s.templateId) : undefined;
    if (s.templateId && (!entry || entry.kind === 'caption')) warnings.push(`unknown template ${s.templateId}`);
    const usable = entry && entry.kind !== 'caption' ? entry : undefined;
    const imageIndex = s.imageIndex !== null && s.imageIndex !== undefined && s.imageIndex < imageCount ? s.imageIndex : null;
    return {
      ...s,
      templateId: usable?.id ?? null,
      params: usable ? coerceParams(usable, s.params) : {},
      imageIndex,
      durationSec: Math.max(s.durationSec, speakingTimeSec(s.voiceover)),
    };
  });
  const minTotal = scenes.reduce((n, s) => n + speakingTimeSec(s.voiceover), 0);
  const total = scenes.reduce((n, s) => n + s.durationSec, 0);
  const target = Math.max(input.targetDurationSec, minTotal);
  if (Math.abs(total - target) > 0.5) {
    const factor = target / total;
    scenes = scenes.map((s) => ({ ...s, durationSec: Math.max(speakingTimeSec(s.voiceover), s.durationSec * factor) }));
  }
  scenes = scenes.map((s) => ({ ...s, durationSec: round(clamp(s.durationSec, 1, 60), 2) }));
  const durationSec = round(scenes.reduce((n, s) => n + s.durationSec, 0), 2);
  const hashtags = script.hashtags.map((h) => `#${h.replace(/^#+/, '').replace(/\s+/g, '_')}`).slice(0, 8);
  return { script: { ...script, captionStyleId, scenes, hashtags }, durationSec, warnings };
}

export async function generateVideoScript(
  llm: LlmProvider,
  input: TextToVideoPromptInput,
  signal?: AbortSignal,
): Promise<StructuredResult<VideoScript> & SanitizedScript> {
  const { system, user } = buildTextToVideoPrompt(input);
  const res = await runStructured(llm, { task: 'text_to_video', system, user, schema: videoScriptSchema, maxTokens: 4096 }, signal);
  return { ...res, ...sanitizeVideoScript(res.data, input) };
}

/** Full narration text of a script (hook is assumed to be scene 1's voice-over). */
export function scriptNarration(script: Pick<VideoScript, 'scenes'>): string {
  return script.scenes.map((s) => s.voiceover.trim()).join(' ');
}
