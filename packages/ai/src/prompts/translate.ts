import { z } from 'zod';
import { LANGUAGE_LABELS_FA, type CaptionSegment, type Language } from '@tadvingari/shared';
import type { LlmProvider, TranslationInput, TranslationProvider, TranslationResult } from '../types';
import { ProviderError } from '../errors';
import { chunk, roundUsd } from '../util';
import { distributeWords, segmentText } from '../text/segment';
import { normalizePersian } from '../text/persian';
import { embedInput, runStructured } from './structured';

const LANGUAGE_NAMES: Record<Language, string> = { fa: 'Persian (Farsi)', en: 'English', ar: 'Arabic' };
void LANGUAGE_LABELS_FA;

export const translationOutputSchema = z.object({
  translations: z.array(z.object({ i: z.number().int().min(0), text: z.string() })),
});

export function buildTranslationPrompt(input: TranslationInput): { system: string; user: string } {
  const system = `You are a professional subtitle translator from ${LANGUAGE_NAMES[input.source]} to ${LANGUAGE_NAMES[input.target]}.
Translate each numbered subtitle line independently but consistently, keeping its meaning, tone and approximate length (subtitles must fit the same on-screen time).
Do not merge, split, drop or reorder lines. Keep names, brands and numbers. ${input.target === 'fa' ? 'Use standard Persian orthography with ZWNJ (half-space) and Persian digits.' : ''}
Reply with ONE JSON object only: {"translations": [{"i": number, "text": string}]} with exactly one entry per input line.`;
  const user = `${input.context ? `Video topic: ${input.context}\n` : ''}Lines:
${input.texts.map((t, i) => `${i}: ${t}`).join('\n')}
${embedInput({ source: input.source, target: input.target, texts: input.texts })}`;
  return { system, user };
}

export interface LlmTranslationOptions {
  /** Lines per LLM call. Default 40. */
  batchSize?: number;
}

/**
 * Translation on top of any LLM provider: batched, index-checked (every line must come back),
 * Persian output normalized. Missing lines cause one retry of that batch, then an error.
 */
export class LlmTranslationProvider implements TranslationProvider {
  readonly name: string;
  private readonly batchSize: number;

  constructor(
    private readonly llm: LlmProvider,
    opts: LlmTranslationOptions = {},
  ) {
    this.name = `llm-translation`;
    this.batchSize = opts.batchSize ?? 40;
  }

  async translate(input: TranslationInput, signal?: AbortSignal): Promise<TranslationResult> {
    if (input.source === input.target) return { texts: [...input.texts], provider: this.name, model: 'identity', costUsd: 0 };
    const out: string[] = new Array<string>(input.texts.length).fill('');
    let costUsd = 0;
    let provider = this.name;
    let model = '';
    let offset = 0;
    for (const batch of chunk(input.texts, this.batchSize)) {
      const nonEmpty = batch.map((t, i) => ({ t, i })).filter((x) => x.t.trim() !== '');
      let missing = nonEmpty;
      for (let attempt = 0; attempt < 2 && missing.length; attempt++) {
        const { system, user } = buildTranslationPrompt({ ...input, texts: missing.map((m) => m.t) });
        const res = await runStructured(this.llm, { task: 'translate', system, user, schema: translationOutputSchema, maxTokens: 8000 }, signal);
        costUsd += res.costUsd;
        provider = res.provider;
        model = res.model;
        const got = new Map(res.data.translations.map((t) => [t.i, t.text.trim()]));
        const still: typeof missing = [];
        missing.forEach((m, k) => {
          const text = got.get(k);
          if (text) out[offset + m.i] = input.target === 'fa' ? normalizePersian(text) : text;
          else still.push(m);
        });
        missing = still;
      }
      if (missing.length) {
        throw new ProviderError(`${provider}: translation missing ${missing.length} line(s)`, { provider, kind: 'invalid_response' });
      }
      offset += batch.length;
    }
    return { texts: out, provider, model, costUsd: roundUsd(costUsd) };
  }
}

/**
 * Translate caption segments while preserving segment ids and start/end times; words of each
 * translated segment are spread across the original time span by length.
 */
export async function translateSegments(
  translator: TranslationProvider,
  segments: readonly CaptionSegment[],
  source: Language,
  target: Language,
  opts: { context?: string; signal?: AbortSignal } = {},
): Promise<TranslationResult & { segments: CaptionSegment[] }> {
  const texts = segments.map(segmentText);
  const res = await translator.translate({ texts, source, target, context: opts.context }, opts.signal);
  if (res.texts.length !== segments.length) {
    throw new ProviderError(`${res.provider}: translation returned ${res.texts.length} lines for ${segments.length}`, {
      provider: res.provider,
      kind: 'invalid_response',
    });
  }
  const translated = segments.map((s, i) => ({ id: s.id, start: s.start, end: s.end, words: distributeWords(res.texts[i]!, s.start, s.end) }));
  return { ...res, segments: translated };
}
