import { computeCost, DEFAULT_COST_TABLE, lookupCost } from '../costs';
import { ProviderError } from '../errors';
import { bearer, invalidResponse, joinUrl, requestJson } from '../http';
import type { LlmInput, LlmProvider, LlmResult } from '../types';
import type { HttpProviderOptions } from './stt';

export interface AnthropicOptions extends HttpProviderOptions {
  model: string;
  /** `anthropic-version` header. Default '2023-06-01' (widest gateway compatibility). */
  apiVersion?: string;
  /** Send `jsonSchema` as `output_config.format` (structured outputs). Default false. */
  structuredOutputs?: boolean;
  /** `output_config.effort` (low|medium|high|xhigh|max); omitted when unset. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  defaultMaxTokens?: number;
}

interface AnthropicResponse {
  model?: string;
  content?: { type: string; text?: string }[];
  stop_reason?: string | null;
  stop_details?: { category?: string | null; explanation?: string | null } | null;
  usage?: { input_tokens?: number; output_tokens?: number };
}

/**
 * Anthropic Messages API (`POST /v1/messages`). Sampling parameters are never sent (current
 * models reject them); JSON is requested through the system prompt and, optionally, structured
 * outputs. A `refusal` stop reason becomes a fallback-able ProviderError.
 */
export class AnthropicLlmProvider implements LlmProvider {
  readonly name = 'anthropic';

  constructor(private readonly opts: AnthropicOptions) {
    if (!opts.apiKey) throw new ProviderError('anthropic: ANTHROPIC_API_KEY is not set', { provider: this.name, kind: 'not_configured' });
  }

  async complete(input: LlmInput, signal?: AbortSignal): Promise<LlmResult> {
    const system = [input.system, input.json ? 'Respond with a single JSON object only, no prose and no code fences.' : undefined]
      .filter(Boolean)
      .join('\n\n');
    const body: Record<string, unknown> = {
      model: this.opts.model,
      max_tokens: input.maxTokens ?? this.opts.defaultMaxTokens ?? 4096,
      messages: input.messages.map((m) => ({ role: m.role, content: m.content })),
    };
    if (system) body.system = system;
    const outputConfig: Record<string, unknown> = {};
    if (this.opts.effort) outputConfig.effort = this.opts.effort;
    if (input.jsonSchema && this.opts.structuredOutputs) outputConfig.format = { type: 'json_schema', schema: input.jsonSchema };
    if (Object.keys(outputConfig).length) body.output_config = outputConfig;

    const res = await requestJson<AnthropicResponse>(
      {
        url: joinUrl(this.opts.baseUrl, '/v1/messages'),
        method: 'POST',
        headers: { 'x-api-key': this.opts.apiKey!, 'anthropic-version': this.opts.apiVersion ?? '2023-06-01' },
        json: body,
      },
      { provider: this.name, fetch: this.opts.fetch, timeoutMs: this.opts.timeoutMs ?? 120_000, signal },
    );
    if (res.stop_reason === 'refusal') {
      throw new ProviderError(`anthropic: request declined${res.stop_details?.category ? ` (${res.stop_details.category})` : ''}`, {
        provider: this.name,
        kind: 'refused',
      });
    }
    if (!Array.isArray(res.content)) throw invalidResponse(this.name, 'missing content', res);
    const text = res.content
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('');
    const usage = { inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 };
    const model = res.model ?? this.opts.model;
    const cost = this.opts.cost ?? lookupCost(DEFAULT_COST_TABLE, 'llm', this.name, this.opts.model).cost;
    return { text, usage, model, provider: this.name, costUsd: computeCost(cost, usage) };
  }
}

export interface OpenAiChatOptions extends HttpProviderOptions {
  model: string;
  /** Some models/gateways require `max_completion_tokens`. Default 'max_tokens'. */
  maxTokensField?: 'max_tokens' | 'max_completion_tokens';
  /** Send `response_format: {type: 'json_object'}` for JSON prompts. Default true. */
  jsonMode?: boolean;
  /** Provider id reported in results (e.g. a gateway's name). Default 'openai-compatible'. */
  providerName?: string;
  defaultMaxTokens?: number;
}

interface ChatResponse {
  model?: string;
  choices?: { message?: { content?: string | { type?: string; text?: string }[] | null; refusal?: string | null }; finish_reason?: string }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** OpenAI-compatible Chat Completions (OpenAI, Iranian AI gateways, self-hosted vLLM/Ollama). */
export class OpenAiCompatibleLlmProvider implements LlmProvider {
  readonly name: string;

  constructor(private readonly opts: OpenAiChatOptions) {
    this.name = opts.providerName ?? 'openai-compatible';
  }

  async complete(input: LlmInput, signal?: AbortSignal): Promise<LlmResult> {
    const messages: { role: string; content: string }[] = [];
    const system = [input.system, input.json ? 'Respond with a single JSON object only.' : undefined].filter(Boolean).join('\n\n');
    if (system) messages.push({ role: 'system', content: system });
    for (const m of input.messages) messages.push({ role: m.role, content: m.content });
    const body: Record<string, unknown> = { model: this.opts.model, messages };
    body[this.opts.maxTokensField ?? 'max_tokens'] = input.maxTokens ?? this.opts.defaultMaxTokens ?? 4096;
    if (input.temperature !== undefined) body.temperature = input.temperature;
    if (input.json && (this.opts.jsonMode ?? true)) body.response_format = { type: 'json_object' };

    const res = await requestJson<ChatResponse>(
      { url: joinUrl(this.opts.baseUrl, '/chat/completions'), method: 'POST', headers: bearer(this.opts.apiKey), json: body },
      { provider: this.name, fetch: this.opts.fetch, timeoutMs: this.opts.timeoutMs ?? 120_000, signal },
    );
    const choice = res.choices?.[0];
    if (!choice?.message) throw invalidResponse(this.name, 'missing choices[0].message', res);
    if (choice.finish_reason === 'content_filter' || choice.message.refusal) {
      throw new ProviderError(`${this.name}: request declined`, { provider: this.name, kind: 'refused' });
    }
    const content = choice.message.content;
    const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((p) => p.text ?? '').join('') : '';
    const usage = { inputTokens: res.usage?.prompt_tokens ?? 0, outputTokens: res.usage?.completion_tokens ?? 0 };
    const cost = this.opts.cost ?? lookupCost(DEFAULT_COST_TABLE, 'llm', 'openai-compatible', this.opts.model).cost;
    return { text, usage, model: res.model ?? this.opts.model, provider: this.name, costUsd: computeCost(cost, usage) };
  }
}
