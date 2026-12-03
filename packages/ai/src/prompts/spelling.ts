import { z } from 'zod';
import type { Word } from '@tadvingari/shared';
import type { LlmProvider } from '../types';
import { chunk, roundUsd } from '../util';
import { normalizePersian } from '../text/persian';
import { embedInput, runStructured } from './structured';

export const spellingOutputSchema = z.object({
  corrections: z.array(z.object({ i: z.number().int().min(0), text: z.string().trim().min(1).max(60) })).max(2000),
});

const SYSTEM = `You proofread automatic Persian (Farsi) speech-recognition transcripts.
You get numbered words. Fix only clear recognition and spelling errors: misspellings, wrong homophones in context, Arabic letters (ي ك), missing half-spaces (ZWNJ) in words like می‌خواهم / کتاب‌ها, and wrong brand names given in the context.
Never merge, split, add, remove or reorder words; never rewrite style or grammar; keep colloquial speech as spoken.
Reply with ONE JSON object only: {"corrections": [{"i": number, "text": string}]} listing only the words you changed (empty list if none).`;

export function buildSpellingPrompt(words: readonly { i: number; t: string }[], context?: string): { system: string; user: string } {
  const user = `${context ? `Context / domain words: ${context}\n` : ''}Words:
${words.map((w) => `${w.i}: ${w.t}`).join('\n')}
${embedInput({ words, context: context ?? null })}`;
  return { system: SYSTEM, user };
}

export interface SpellingCorrectionResult {
  words: Word[];
  /** Indexes (into the input) of changed words. */
  changed: number[];
  provider: string;
  model: string;
  costUsd: number;
}

/**
 * LLM spelling correction of a transcript that preserves timings: only word texts change.
 * Corrections containing whitespace (merges/splits) or absurd rewrites are rejected.
 */
export async function correctTranscriptSpelling(
  llm: LlmProvider,
  words: readonly Word[],
  opts: { context?: string; batchSize?: number; signal?: AbortSignal } = {},
): Promise<SpellingCorrectionResult> {
  const out = words.map((w) => ({ ...w }));
  const changed: number[] = [];
  let costUsd = 0;
  let provider = llm.name;
  let model = '';
  const indexed = words.map((w, i) => ({ i, t: w.text }));
  for (const batch of chunk(indexed, opts.batchSize ?? 250)) {
    const { system, user } = buildSpellingPrompt(batch, opts.context);
    const res = await runStructured(llm, { task: 'spelling', system, user, schema: spellingOutputSchema, maxTokens: 4000 }, opts.signal);
    costUsd += res.costUsd;
    provider = res.provider;
    model = res.model;
    const allowed = new Set(batch.map((b) => b.i));
    for (const c of res.data.corrections) {
      if (!allowed.has(c.i)) continue;
      const original = out[c.i]!.text;
      const text = normalizePersian(c.text);
      if (/\s/.test(text) || text === original) continue;
      if (text.length > original.length * 2 + 6) continue;
      out[c.i] = { ...out[c.i]!, text };
      changed.push(c.i);
    }
  }
  return { words: out, changed: [...new Set(changed)].sort((a, b) => a - b), provider, model, costUsd: roundUsd(costUsd) };
}
