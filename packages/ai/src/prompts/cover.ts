import { z } from 'zod';
import type { Aspect } from '@tadvingari/shared';
import type { LlmProvider } from '../types';
import { createRng, seedFrom } from '../util';
import { embedInput, runStructured, type StructuredResult } from './structured';

export interface CoverPromptInput {
  /** Persian title shown on the cover (rendered by our templates, never by the image model). */
  title: string;
  subtitle?: string;
  /** Style hint: 'minimal' | 'bold' | 'luxury' | free text. */
  style?: string;
  aspect: Aspect;
  /** Topic/transcript excerpt to inspire the background. */
  topic?: string;
  brandColors?: string[];
}

export const TEXT_PLACEMENTS = ['top', 'center', 'bottom'] as const;

export const coverDesignSchema = z.object({
  /** English prompt for the image model: background only, NO text/letters. */
  imagePrompt: z.string().trim().min(10).max(1000),
  negativePrompt: z.string().max(500).default('text, letters, watermark, logo, blurry'),
  palette: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).min(2).max(5),
  textPlacement: z.enum(TEXT_PLACEMENTS),
  mood: z.string().max(40).default('vibrant'),
});
export type CoverDesign = z.output<typeof coverDesignSchema>;

const SYSTEM = `You art-direct thumbnail covers for Persian short videos.
Design a background image prompt (in English) for an image model, plus a colour palette and where the Persian title text will be placed.
The image must contain NO text, letters, numbers or logos (the title is overlaid later by our renderer). Leave calm negative space where the text goes.
Reply with ONE JSON object only: {"imagePrompt": string, "negativePrompt": string, "palette": ["#rrggbb", ...2-5], "textPlacement": "top"|"center"|"bottom", "mood": string}`;

export function buildCoverPrompt(input: CoverPromptInput): { system: string; user: string } {
  const user = `Cover title (Persian): ${input.title}
${input.subtitle ? `Subtitle: ${input.subtitle}\n` : ''}Aspect: ${input.aspect}. Style: ${input.style ?? 'bold, modern'}.
${input.topic ? `Topic: ${input.topic.slice(0, 800)}\n` : ''}${input.brandColors?.length ? `Brand colours (prefer these): ${input.brandColors.join(', ')}\n` : ''}${embedInput(input)}`;
  return { system: SYSTEM, user };
}

const PALETTES: string[][] = [
  ['#5b21b6', '#f59e0b', '#ffffff'],
  ['#0f172a', '#22d3ee', '#f8fafc'],
  ['#7c2d12', '#fbbf24', '#fff7ed'],
  ['#064e3b', '#a3e635', '#ecfdf5'],
  ['#831843', '#f472b6', '#fdf2f8'],
  ['#1e3a8a', '#60a5fa', '#eff6ff'],
];

/** Deterministic cover design when no LLM is used/available (and the mock's answer). */
export function fallbackCoverDesign(input: CoverPromptInput): CoverDesign {
  const rng = createRng(seedFrom(`${input.title}|${input.style ?? ''}`));
  const palette = input.brandColors?.filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 5) ?? [];
  const base = PALETTES[Math.floor(rng() * PALETTES.length)]!;
  const finalPalette = palette.length >= 2 ? palette : base;
  const style = input.style ?? 'bold modern';
  return {
    imagePrompt: `Abstract ${style} background for a social media video cover, soft gradient in ${finalPalette.join(', ')}, subtle geometric shapes and light bokeh, high contrast, clean negative space for a headline, ${input.aspect === '9:16' ? 'vertical' : input.aspect === '1:1' ? 'square' : 'horizontal'} composition, no text`,
    negativePrompt: 'text, letters, typography, watermark, logo, signature, blurry, low quality',
    palette: finalPalette,
    textPlacement: TEXT_PLACEMENTS[Math.floor(rng() * TEXT_PLACEMENTS.length)]!,
    mood: 'vibrant',
  };
}

export async function generateCoverDesign(llm: LlmProvider, input: CoverPromptInput, signal?: AbortSignal): Promise<StructuredResult<CoverDesign>> {
  const { system, user } = buildCoverPrompt(input);
  return runStructured(llm, { task: 'cover', system, user, schema: coverDesignSchema, maxTokens: 1200 }, signal);
}
