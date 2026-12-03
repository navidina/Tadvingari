import { z } from 'zod';
import { TRANSITION_TYPES, type Aspect } from '@tadvingari/shared';
import type { LlmProvider } from '../types';
import { ProviderError } from '../errors';
import { clamp, round } from '../util';
import { coerceParams, type TemplateCatalogEntry } from './catalog';
import { embedInput, runStructured, type StructuredResult } from './structured';

/** Moods of the system music library (`music_tracks.mood`). */
export const MUSIC_MOODS = ['happy', 'calm', 'energetic', 'focus', 'inspiring', 'epic'] as const;
export type MusicMood = (typeof MUSIC_MOODS)[number];

export interface DirectorAssetRef {
  id: string;
  kind: 'video' | 'image' | 'audio' | 'logo';
  name?: string;
  durationSec?: number;
}

export interface DirectorPromptInput {
  /** The user's Persian description of the video. */
  brief: string;
  aspect: Aspect;
  targetDurationSec: number;
  catalog: TemplateCatalogEntry[];
  assets?: DirectorAssetRef[];
  brand?: { name?: string; colors?: string[] };
}

const paramValue = z.union([z.string(), z.number(), z.boolean()]);

export const directorSceneSchema = z.object({
  templateId: z.string().min(1),
  start: z.number().min(0),
  duration: z.number().positive(),
  params: z.record(z.string(), paramValue).default({}),
  assetId: z.string().nullish(),
  transitionIn: z.enum(TRANSITION_TYPES).nullish(),
});

export const directorPlanSchema = z.object({
  title: z.string().trim().min(1).max(120),
  summaryFa: z.string().max(600).default(''),
  background: z.string().max(64).default('#000000'),
  scenes: z.array(directorSceneSchema).min(1).max(40),
  captionStyleId: z.string().nullish(),
  musicMood: z.enum(MUSIC_MOODS).nullish(),
  voiceover: z.string().max(4000).nullish(),
});
export type DirectorPlan = z.output<typeof directorPlanSchema>;
export type DirectorScene = z.output<typeof directorSceneSchema>;

const SYSTEM = `You are "Smart Director", the AI video director of a Persian (Farsi) online video editor.
The user describes a short video in Persian. Compose it ONLY from the template catalog you are given.
Rules:
- Reply with ONE JSON object and nothing else, matching this shape:
  {"title": string, "summaryFa": string, "background": css color,
   "scenes": [{"templateId": string, "start": seconds, "duration": seconds, "params": {key: value}, "assetId": string|null, "transitionIn": "none"|"fade"|"slide-left"|"slide-right"|"slide-up"|"zoom"|"blur"|"wipe"|null}],
   "captionStyleId": string|null, "musicMood": "happy"|"calm"|"energetic"|"focus"|"inspiring"|"epic"|null, "voiceover": string|null}
- templateId must be an id from the catalog; never invent ids. Templates of kind "scene" fill the whole frame and play one after another; kind "motion" are text overlays that may overlap scenes; a kind "caption" template may only be used as captionStyleId.
- Fill text params with short, natural, correct Persian (Persian digits for prices and dates). Respect maxLength, select options and number ranges.
- Use the user's assets (by id) for image params or assetId when relevant; never invent asset ids.
- The video must fit the target duration; scenes start at 0 and should not leave gaps.
- title and summaryFa are Persian. voiceover (optional) is a Persian narration that fits the duration (≈ 2.5 words per second).`;

export function buildDirectorPrompt(input: DirectorPromptInput): { system: string; user: string } {
  const user = `Brief (Persian): ${input.brief}
Aspect ratio: ${input.aspect}. Target duration: ${input.targetDurationSec} seconds.
The full input (catalog, assets, brand) is below as JSON.
${embedInput({
  brief: input.brief,
  aspect: input.aspect,
  targetDurationSec: input.targetDurationSec,
  assets: input.assets ?? [],
  brand: input.brand ?? null,
  catalog: input.catalog,
})}`;
  return { system: SYSTEM, user };
}

export interface SanitizedPlan {
  plan: DirectorPlan;
  durationSec: number;
  warnings: string[];
}

/**
 * Make an LLM plan safe to turn into a ProjectDoc: unknown/unsuitable templates dropped,
 * params coerced to their declared types, asset ids restricted to the user's, timings clamped
 * to the target duration with full-frame scenes laid out back-to-back.
 */
export function sanitizeDirectorPlan(plan: DirectorPlan, input: Pick<DirectorPromptInput, 'catalog' | 'assets' | 'targetDurationSec'>): SanitizedPlan {
  const warnings: string[] = [];
  const byId = new Map(input.catalog.map((c) => [c.id, c]));
  const assetIds = new Set((input.assets ?? []).map((a) => a.id));
  const maxTotal = input.targetDurationSec * 1.25;

  let captionStyleId = plan.captionStyleId ?? null;
  if (captionStyleId && byId.get(captionStyleId)?.kind !== 'caption') {
    warnings.push(`unknown caption style ${captionStyleId}`);
    captionStyleId = null;
  }

  const kept: DirectorScene[] = [];
  for (const s of plan.scenes) {
    const entry = byId.get(s.templateId);
    if (!entry) {
      warnings.push(`unknown template ${s.templateId}`);
      continue;
    }
    if (entry.kind === 'caption') {
      captionStyleId ??= entry.id;
      continue;
    }
    kept.push({
      ...s,
      params: coerceParams(entry, s.params, assetIds),
      assetId: s.assetId && assetIds.has(s.assetId) ? s.assetId : null,
      transitionIn: s.transitionIn ?? null,
    });
  }

  if (!kept.length) {
    const fallback = input.catalog.find((c) => c.kind === 'scene') ?? input.catalog.find((c) => c.kind === 'motion');
    if (!fallback) throw new ProviderError('director: catalog has no usable templates', { provider: 'director', kind: 'bad_request' });
    warnings.push('no valid scenes; using fallback template');
    kept.push({ templateId: fallback.id, start: 0, duration: input.targetDurationSec, params: coerceParams(fallback, {}), assetId: null, transitionIn: null });
  }

  // full-frame scenes: sequential, no gaps, in the model's order
  let cursor = 0;
  const scenes: DirectorScene[] = [];
  for (const s of kept) {
    const entry = byId.get(s.templateId)!;
    if (entry.kind === 'scene') {
      const duration = round(clamp(s.duration, 0.5, Math.max(0.5, maxTotal - cursor)));
      if (cursor >= maxTotal) {
        warnings.push(`scene ${s.templateId} beyond target duration dropped`);
        continue;
      }
      scenes.push({ ...s, start: round(cursor), duration });
      cursor += duration;
    }
  }
  const sceneEnd = cursor;
  const total = sceneEnd > 0 ? sceneEnd : Math.min(maxTotal, Math.max(...kept.map((s) => s.start + s.duration)));
  for (const s of kept) {
    if (byId.get(s.templateId)!.kind !== 'motion') continue;
    const start = round(clamp(s.start, 0, Math.max(0, total - 0.5)));
    const duration = round(clamp(s.duration, 0.5, total - start));
    scenes.push({ ...s, start, duration });
  }
  const durationSec = round(Math.max(...scenes.map((s) => s.start + s.duration)));
  return { plan: { ...plan, captionStyleId, scenes }, durationSec, warnings };
}

export async function generateDirectorPlan(
  llm: LlmProvider,
  input: DirectorPromptInput,
  signal?: AbortSignal,
): Promise<StructuredResult<DirectorPlan> & SanitizedPlan> {
  const { system, user } = buildDirectorPrompt(input);
  const res = await runStructured(llm, { task: 'director', system, user, schema: directorPlanSchema, maxTokens: 4096 }, signal);
  return { ...res, ...sanitizeDirectorPlan(res.data, input) };
}
