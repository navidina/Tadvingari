/*
 * Produce hypothesis transcripts by running one of our STT provider implementations over the
 * dataset's audio. Iranian services without a public API are evaluated by exporting their
 * transcripts (txt/srt/vtt) into `hyp/<service>/` by hand — see docs/research/stt-evaluation.md.
 */
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MockSttProvider, OpenAiCompatibleSttProvider, WhisperServiceSttProvider } from '@tadvingari/ai';
import type { Language } from '@tadvingari/shared';
import type { Dataset } from './dataset';

/** The STT surface we need (structurally compatible with `SttProvider` from @tadvingari/ai). */
export interface SttLike {
  readonly name: string;
  transcribe(
    input: { filePath: string; language: Language; durationSec?: number; prompt?: string },
    signal?: AbortSignal,
  ): Promise<{ text: string; durationSec: number; model: string; costUsd: number; segments: Array<{ words: Array<{ text: string; start: number; end: number; confidence?: number }> }> }>;
}

export type ProviderKind = 'mock' | 'whisper-service' | 'openai-compatible';
export const PROVIDER_KINDS: readonly ProviderKind[] = ['mock', 'whisper-service', 'openai-compatible'];

export interface ProviderConfig {
  kind: ProviderKind;
  /** Base URL (whisper-service: service root; openai-compatible: `.../v1`). */
  url?: string;
  model?: string;
  apiKey?: string;
  timeoutMs?: number;
}

export function createSttProvider(cfg: ProviderConfig): SttLike {
  switch (cfg.kind) {
    case 'mock':
      return new MockSttProvider();
    case 'whisper-service':
      if (!cfg.url) throw new Error('whisper-service needs --url (e.g. http://localhost:8001)');
      return new WhisperServiceSttProvider({ baseUrl: cfg.url, model: cfg.model, apiKey: cfg.apiKey, timeoutMs: cfg.timeoutMs });
    case 'openai-compatible':
      if (!cfg.url) throw new Error('openai-compatible needs --url (e.g. https://api.example.com/v1)');
      return new OpenAiCompatibleSttProvider({ baseUrl: cfg.url, model: cfg.model, apiKey: cfg.apiKey, timeoutMs: cfg.timeoutMs });
  }
}

export interface TranscribeOptions {
  /** Folder name under `hyp/` (default: provider name, plus `-<model>` when a model is set). */
  label: string;
  language?: Language;
  /** Parallel requests (default 2). */
  concurrency?: number;
  /** Re-transcribe samples that already have a hypothesis file. */
  force?: boolean;
  /** Domain prompt (brand names) passed to providers that support it. */
  prompt?: string;
  signal?: AbortSignal;
  onSample?: (e: { id: string; status: 'done' | 'skipped' | 'failed'; ms?: number; error?: string }) => void;
}

export interface TranscribeSummary {
  label: string;
  done: number;
  skipped: number;
  failed: Array<{ id: string; error: string }>;
  noAudio: string[];
  totalCostUsd: number;
  totalMs: number;
}

/** Run `provider` over every sample that has audio; writes `hyp/<label>/<id>.json`. */
export async function transcribeDataset(dataset: Dataset, provider: SttLike, opts: TranscribeOptions): Promise<TranscribeSummary> {
  if (!/^[\w.-]+$/.test(opts.label)) throw new Error(`invalid label "${opts.label}" (letters, digits, . _ - only)`);
  const outDir = join(dataset.root, 'hyp', opts.label);
  await mkdir(outDir, { recursive: true });
  const summary: TranscribeSummary = { label: opts.label, done: 0, skipped: 0, failed: [], noAudio: [], totalCostUsd: 0, totalMs: 0 };
  const queue = dataset.samples.filter((s) => {
    if (!s.audio) summary.noAudio.push(s.id);
    return Boolean(s.audio);
  });
  const concurrency = Math.max(1, opts.concurrency ?? 2);

  const worker = async () => {
    for (;;) {
      const sample = queue.shift();
      if (!sample) return;
      if (opts.signal?.aborted) return;
      const outFile = join(outDir, `${sample.id}.json`);
      if (!opts.force && (await stat(outFile).then(() => true, () => false))) {
        summary.skipped++;
        opts.onSample?.({ id: sample.id, status: 'skipped' });
        continue;
      }
      const t0 = Date.now();
      try {
        const res = await provider.transcribe(
          { filePath: join(dataset.root, sample.audio!), language: opts.language ?? 'fa', durationSec: sample.durationSec, prompt: opts.prompt },
          opts.signal,
        );
        const ms = Date.now() - t0;
        const words = res.segments.flatMap((s) => s.words.map((w) => ({ text: w.text, start: w.start, end: w.end, confidence: w.confidence })));
        await writeFile(
          outFile,
          `${JSON.stringify({ provider: provider.name, model: res.model, durationSec: res.durationSec, costUsd: res.costUsd, latencyMs: ms, text: res.text, words }, null, 2)}\n`,
        );
        summary.done++;
        summary.totalCostUsd += res.costUsd;
        summary.totalMs += ms;
        opts.onSample?.({ id: sample.id, status: 'done', ms });
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        summary.failed.push({ id: sample.id, error });
        opts.onSample?.({ id: sample.id, status: 'failed', error });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, worker));
  return summary;
}
