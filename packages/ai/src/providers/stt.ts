import { openAsBlob } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Language, Word } from '@tadvingari/shared';
import { computeCost, DEFAULT_COST_TABLE, lookupCost } from '../costs';
import { ProviderError } from '../errors';
import { bearer, invalidResponse, joinUrl, requestJson, type FetchLike } from '../http';
import { probeDurationSec, transcodeToMp3 } from '../media/ffmpeg';
import { distributeWords, groupWordsIntoSegments, type SegmentOptions } from '../text/segment';
import { normalizeTranscriptWords, wordsToText } from '../text/persian';
import type { CostModel, SttInput, SttProvider, SttResult } from '../types';
import { round } from '../util';

export interface HttpProviderOptions {
  baseUrl: string;
  apiKey?: string;
  model?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  /** Price override (defaults to DEFAULT_COST_TABLE). */
  cost?: CostModel;
}

interface RawWord {
  text?: string;
  word?: string;
  start: number;
  end: number;
  probability?: number;
  confidence?: number;
}

interface RawSegment {
  start: number;
  end: number;
  text?: string;
  words?: RawWord[];
}

const LANGUAGE_FROM_NAME: Record<string, Language> = { fa: 'fa', persian: 'fa', farsi: 'fa', en: 'en', english: 'en', ar: 'ar', arabic: 'ar' };

function toWord(w: RawWord): Word | null {
  const text = (w.text ?? w.word ?? '').trim();
  if (!text || !Number.isFinite(w.start) || !Number.isFinite(w.end)) return null;
  const word: Word = { text, start: Math.max(0, w.start), end: Math.max(w.start, w.end) };
  const conf = w.probability ?? w.confidence;
  if (typeof conf === 'number' && Number.isFinite(conf)) word.confidence = Math.min(1, Math.max(0, conf));
  return word;
}

/** Turn provider words/segments into normalized words and caption segments. */
export function buildSttResult(
  raw: { words?: RawWord[]; segments?: RawSegment[]; duration?: number; language?: string },
  ctx: { provider: string; model: string; language: Language; durationSec?: number; costModel: CostModel; segmentOptions?: SegmentOptions },
): SttResult {
  let words: Word[] = (raw.words ?? []).map(toWord).filter((w): w is Word => w !== null);
  if (!words.length && raw.segments?.length) {
    words = raw.segments.flatMap((s) => (s.words?.length ? s.words.map(toWord).filter((w): w is Word => w !== null) : distributeWords((s.text ?? '').trim(), s.start, s.end)));
  }
  const language = LANGUAGE_FROM_NAME[(raw.language ?? '').toLowerCase()] ?? ctx.language;
  const normalized = language === 'en' ? words.sort((a, b) => a.start - b.start) : normalizeTranscriptWords(words);
  const durationSec = round(raw.duration ?? ctx.durationSec ?? normalized.at(-1)?.end ?? 0);
  return {
    language,
    durationSec,
    text: wordsToText(normalized),
    segments: groupWordsIntoSegments(normalized, ctx.segmentOptions),
    provider: ctx.provider,
    model: ctx.model,
    costUsd: computeCost(ctx.costModel, { seconds: durationSec }),
  };
}

/**
 * Our self-hosted faster-whisper service (`services/stt-whisper`):
 * `POST /transcribe` multipart {file, language, vad, initial_prompt} →
 * `{language, duration, model?, words: [{text,start,end,probability}], segments: [...]}`.
 */
export class WhisperServiceSttProvider implements SttProvider {
  readonly name = 'whisper-service';

  constructor(private readonly opts: HttpProviderOptions & { vad?: boolean; segmentOptions?: SegmentOptions }) {}

  async transcribe(input: SttInput, signal?: AbortSignal): Promise<SttResult> {
    const form = new FormData();
    form.append('file', await openAsBlob(input.filePath), path.basename(input.filePath));
    form.append('language', input.language);
    form.append('vad', String(this.opts.vad ?? true));
    form.append('word_timestamps', 'true');
    if (input.prompt) form.append('initial_prompt', input.prompt);
    const res = await requestJson<{ language?: string; duration?: number; model?: string; words?: RawWord[]; segments?: RawSegment[] }>(
      { url: joinUrl(this.opts.baseUrl, '/transcribe'), method: 'POST', body: form, headers: bearer(this.opts.apiKey) },
      { provider: this.name, fetch: this.opts.fetch, timeoutMs: this.opts.timeoutMs ?? 30 * 60_000, signal },
    );
    if (!Array.isArray(res.words) && !Array.isArray(res.segments)) throw invalidResponse(this.name, 'missing words/segments', res);
    const model = res.model ?? this.opts.model ?? 'faster-whisper';
    return buildSttResult(res, {
      provider: this.name,
      model,
      language: input.language,
      durationSec: input.durationSec,
      costModel: this.opts.cost ?? lookupCost(DEFAULT_COST_TABLE, 'stt', this.name, model).cost,
      segmentOptions: this.opts.segmentOptions,
    });
  }

  /** `GET /health` of the service. */
  async health(signal?: AbortSignal): Promise<{ ok: boolean; model?: string; device?: string }> {
    return requestJson({ url: joinUrl(this.opts.baseUrl, '/health') }, { provider: this.name, fetch: this.opts.fetch, timeoutMs: 5000, signal });
  }
}

/** Upload limit of OpenAI-style transcription endpoints (25 MB) with headroom. */
const OPENAI_MAX_UPLOAD = 24 * 1024 * 1024;

/**
 * OpenAI-compatible `POST /audio/transcriptions` with `response_format=verbose_json` and word +
 * segment timestamp granularities (OpenAI, Groq-style and self-hosted whisper servers).
 * Files over 24 MB are re-encoded to 32 kbps mono MP3 first.
 */
export class OpenAiCompatibleSttProvider implements SttProvider {
  readonly name = 'openai-compatible';

  constructor(private readonly opts: HttpProviderOptions & { segmentOptions?: SegmentOptions }) {}

  async transcribe(input: SttInput, signal?: AbortSignal): Promise<SttResult> {
    const model = this.opts.model ?? 'whisper-1';
    let filePath = input.filePath;
    let tmp: string | null = null;
    try {
      const size = (await stat(filePath)).size;
      if (size > OPENAI_MAX_UPLOAD) {
        tmp = await mkdtemp(path.join(tmpdir(), 'tadv-stt-'));
        filePath = await transcodeToMp3(filePath, path.join(tmp, 'audio.mp3'), signal);
        if ((await stat(filePath)).size > OPENAI_MAX_UPLOAD) {
          throw new ProviderError(`${this.name}: audio too long for a single upload`, { provider: this.name, kind: 'bad_request' });
        }
      }
      const form = new FormData();
      form.append('file', await openAsBlob(filePath), path.basename(filePath));
      form.append('model', model);
      form.append('language', input.language);
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'word');
      form.append('timestamp_granularities[]', 'segment');
      if (input.prompt) form.append('prompt', input.prompt);
      const res = await requestJson<{ language?: string; duration?: number; text?: string; words?: RawWord[]; segments?: RawSegment[] }>(
        { url: joinUrl(this.opts.baseUrl, '/audio/transcriptions'), method: 'POST', body: form, headers: bearer(this.opts.apiKey) },
        { provider: this.name, fetch: this.opts.fetch, timeoutMs: this.opts.timeoutMs ?? 15 * 60_000, signal },
      );
      if (!Array.isArray(res.words) && !Array.isArray(res.segments)) throw invalidResponse(this.name, 'verbose_json without words/segments', res);
      let durationSec = res.duration ?? input.durationSec;
      if (durationSec === undefined) durationSec = await probeDurationSec(input.filePath, signal).catch(() => undefined);
      return buildSttResult(
        { ...res, duration: durationSec },
        {
          provider: this.name,
          model,
          language: input.language,
          durationSec,
          costModel: this.opts.cost ?? lookupCost(DEFAULT_COST_TABLE, 'stt', this.name, model).cost,
          segmentOptions: this.opts.segmentOptions,
        },
      );
    } finally {
      if (tmp) await rm(tmp, { recursive: true, force: true });
    }
  }
}
