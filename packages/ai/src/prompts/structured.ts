import { z } from 'zod';
import { ProviderError } from '../errors';
import type { CostReport, LlmInput, LlmProvider, LlmTask } from '../types';
import { roundUsd } from '../util';

/*
 * Structured LLM calls: prompt → JSON → zod validation, with one repair round-trip when the
 * model's output does not parse or validate. Prompt builders embed their input as
 * `<input_json>…</input_json>` so any model (and the deterministic mock) sees the exact data.
 */

export const INPUT_OPEN = '<input_json>';
export const INPUT_CLOSE = '</input_json>';

export function embedInput(data: unknown): string {
  return `${INPUT_OPEN}\n${JSON.stringify(data)}\n${INPUT_CLOSE}`;
}

/** Extract the embedded input of a prompt (used by the mock LLM). */
export function readEmbeddedInput(text: string): unknown {
  const start = text.lastIndexOf(INPUT_OPEN);
  const end = text.lastIndexOf(INPUT_CLOSE);
  if (start < 0 || end < start) return undefined;
  try {
    return JSON.parse(text.slice(start + INPUT_OPEN.length, end));
  } catch {
    return undefined;
  }
}

/**
 * Parse the first JSON object/array in a model response: tolerates ```json fences, prose
 * before/after, and trailing commas.
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidates = [trimmed, fenced?.[1]?.trim()].filter((c): c is string => Boolean(c));
  for (const c of candidates) {
    const parsed = tryParse(c);
    if (parsed !== undefined) return parsed;
  }
  // first balanced {...} or [...] block
  for (const open of ['{', '[']) {
    const close = open === '{' ? '}' : ']';
    const startIdx = trimmed.indexOf(open);
    if (startIdx < 0) continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = startIdx; i < trimmed.length; i++) {
      const ch = trimmed[i]!;
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === open) depth++;
      else if (ch === close && --depth === 0) {
        const parsed = tryParse(trimmed.slice(startIdx, i + 1));
        if (parsed !== undefined) return parsed;
        break;
      }
    }
  }
  return undefined;
}

function tryParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    try {
      return JSON.parse(s.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      return undefined;
    }
  }
}

export interface StructuredResult<T> extends CostReport {
  data: T;
  usage: { inputTokens: number; outputTokens: number };
  /** Number of LLM calls made (2 when a repair was needed). */
  attempts: number;
}

export interface StructuredCall<S extends z.ZodType> {
  task: LlmTask;
  system: string;
  user: string;
  schema: S;
  maxTokens?: number;
  temperature?: number;
  /** Send the JSON Schema of `schema` along (providers that support structured output use it). */
  sendSchema?: boolean;
}

function formatIssues(err: z.ZodError): string {
  return err.issues
    .slice(0, 12)
    .map((i) => `- ${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('\n');
}

/** Run a structured prompt; throws ProviderError(kind 'invalid_response') if the output stays invalid. */
export async function runStructured<S extends z.ZodType>(llm: LlmProvider, call: StructuredCall<S>, signal?: AbortSignal): Promise<StructuredResult<z.output<S>>> {
  let jsonSchema: Record<string, unknown> | undefined;
  if (call.sendSchema) {
    try {
      jsonSchema = z.toJSONSchema(call.schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
    } catch {
      jsonSchema = undefined;
    }
  }
  const base: LlmInput = {
    system: call.system,
    messages: [{ role: 'user', content: call.user }],
    maxTokens: call.maxTokens ?? 4096,
    temperature: call.temperature,
    json: true,
    jsonSchema,
    task: call.task,
  };
  let costUsd = 0;
  const usage = { inputTokens: 0, outputTokens: 0 };
  let lastProvider = llm.name;
  let lastModel = '';
  let input = base;
  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await llm.complete(input, signal);
    costUsd += res.costUsd;
    usage.inputTokens += res.usage.inputTokens;
    usage.outputTokens += res.usage.outputTokens;
    lastProvider = res.provider;
    lastModel = res.model;
    const json = extractJson(res.text);
    if (json === undefined) {
      lastError = 'the response did not contain a JSON object';
    } else {
      const parsed = call.schema.safeParse(json);
      if (parsed.success) {
        return { data: parsed.data, provider: lastProvider, model: lastModel, costUsd: roundUsd(costUsd), usage, attempts: attempt };
      }
      lastError = formatIssues(parsed.error);
    }
    input = {
      ...base,
      messages: [
        { role: 'user', content: call.user },
        { role: 'assistant', content: res.text.slice(0, 8000) || '(empty)' },
        {
          role: 'user',
          content: `Your previous answer was not valid for the required schema:\n${lastError}\nReply again with ONLY the corrected JSON object.`,
        },
      ],
    };
  }
  throw new ProviderError(`${lastProvider}: ${call.task} output failed validation: ${lastError}`, {
    provider: lastProvider,
    kind: 'invalid_response',
  });
}
