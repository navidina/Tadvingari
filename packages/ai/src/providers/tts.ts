import type { Language } from '@tadvingari/shared';
import { computeCost, DEFAULT_COST_TABLE, lookupCost } from '../costs';
import { ProviderError } from '../errors';
import { bearer, invalidResponse, joinUrl, requestBinary } from '../http';
import { concatWav, wavDurationSec } from '../media/encode';
import { probeBytesDurationSec } from '../media/ffmpeg';
import { normalizePersian } from '../text/persian';
import type { CostModel, TtsInput, TtsProvider, TtsResult, TtsVoice } from '../types';
import { clamp, round } from '../util';
import { MOCK_VOICES } from './mock/tts';
import type { HttpProviderOptions } from './stt';

/** Split long text at sentence boundaries into chunks of at most `max` characters. */
export function splitForTts(text: string, max: number): string[] {
  const sentences = text.match(/[^.!?؟…\n]+[.!?؟…]*\s*/g) ?? [text];
  const chunks: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if (s.length > max) {
      if (cur) chunks.push(cur.trim());
      cur = '';
      for (let i = 0; i < s.length; i += max) chunks.push(s.slice(i, i + max).trim());
      continue;
    }
    if (cur.length + s.length > max) {
      chunks.push(cur.trim());
      cur = '';
    }
    cur += s;
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks.filter(Boolean);
}

async function audioDuration(data: Uint8Array, mime: string, signal?: AbortSignal): Promise<number> {
  const fromHeader = mime.includes('wav') ? wavDurationSec(data) : null;
  if (fromHeader !== null) return fromHeader;
  const ext = mime.includes('mpeg') || mime.includes('mp3') ? 'mp3' : mime.includes('ogg') || mime.includes('opus') ? 'ogg' : mime.includes('wav') ? 'wav' : 'bin';
  return probeBytesDurationSec(data, ext, signal);
}

function costFor(cost: CostModel, characters: number, seconds: number): number {
  return computeCost(cost, { characters, seconds });
}

export interface OpenAiTtsOptions extends HttpProviderOptions {
  model?: string;
  /** Our voice id → provider voice name. */
  voiceMap?: Record<string, string>;
}

const OPENAI_VOICE_MAP: Record<string, string> = {
  'fa-mina': 'nova',
  'fa-arash': 'onyx',
  'en-emma': 'shimmer',
  'en-james': 'echo',
  'ar-layla': 'nova',
  'ar-omar': 'onyx',
};

/** OpenAI-compatible `POST /audio/speech` (WAV output, ≤ 4096 chars per request, chunks concatenated). */
export class OpenAiCompatibleTtsProvider implements TtsProvider {
  readonly name = 'openai-compatible';

  constructor(private readonly opts: OpenAiTtsOptions) {}

  listVoices(language?: Language): TtsVoice[] {
    return MOCK_VOICES.filter((v) => !language || v.language === language);
  }

  async synthesize(input: TtsInput, signal?: AbortSignal): Promise<TtsResult> {
    const model = this.opts.model ?? 'tts-1';
    const text = input.language === 'fa' ? normalizePersian(input.text) : input.text.trim();
    const voiceId = input.voice ?? this.listVoices(input.language)[0]?.id ?? 'fa-mina';
    const voice = this.opts.voiceMap?.[voiceId] ?? OPENAI_VOICE_MAP[voiceId] ?? voiceId;
    const parts: Uint8Array[] = [];
    for (const chunk of splitForTts(text, 4000)) {
      const res = await requestBinary(
        {
          url: joinUrl(this.opts.baseUrl, '/audio/speech'),
          method: 'POST',
          headers: bearer(this.opts.apiKey),
          json: { model, input: chunk, voice, response_format: 'wav', speed: clamp(input.speed ?? 1, 0.25, 4) },
        },
        { provider: this.name, fetch: this.opts.fetch, timeoutMs: this.opts.timeoutMs ?? 120_000, signal },
      );
      if (!res.data.length) throw invalidResponse(this.name, 'empty audio');
      parts.push(res.data);
    }
    const audio = concatWav(parts);
    if (!audio) throw invalidResponse(this.name, 'audio chunks are not concatenable WAV');
    const durationSec = round(await audioDuration(audio, 'audio/wav', signal));
    const characters = [...text].length;
    const cost = this.opts.cost ?? lookupCost(DEFAULT_COST_TABLE, 'tts', this.name, model).cost;
    return { audio, mime: 'audio/wav', durationSec, characters, provider: this.name, model, costUsd: costFor(cost, characters, durationSec) };
  }
}

export interface HttpTtsOptions extends HttpProviderOptions {
  /** Path of the synthesis endpoint. Default '/synthesize'. */
  path?: string;
  voices?: TtsVoice[];
}

interface HttpTtsJson {
  audio?: string;
  audio_base64?: string;
  mime?: string;
  duration?: number;
  words?: { text: string; start: number; end: number }[];
  model?: string;
}

/**
 * Generic adapter for self-hosted Persian TTS servers (Piper/Coqui/VITS wrappers, Iranian TTS
 * APIs). Contract: `POST <base>/synthesize` JSON `{text, language, voice, speed, format:'wav'}` →
 * either raw `audio/*` bytes, or JSON `{audio|audio_base64, mime?, duration?, words?}`.
 */
export class HttpTtsProvider implements TtsProvider {
  readonly name = 'http';

  constructor(private readonly opts: HttpTtsOptions) {}

  listVoices(language?: Language): TtsVoice[] {
    return (this.opts.voices ?? MOCK_VOICES).filter((v) => !language || v.language === language);
  }

  async synthesize(input: TtsInput, signal?: AbortSignal): Promise<TtsResult> {
    const text = input.language === 'fa' ? normalizePersian(input.text) : input.text.trim();
    const voice = input.voice ?? this.listVoices(input.language)[0]?.id;
    const res = await requestBinary(
      {
        url: joinUrl(this.opts.baseUrl, this.opts.path ?? '/synthesize'),
        method: 'POST',
        headers: { ...bearer(this.opts.apiKey), accept: 'audio/wav, application/json' },
        json: { text, language: input.language, voice, speed: clamp(input.speed ?? 1, 0.5, 2), format: 'wav', ...(this.opts.model ? { model: this.opts.model } : {}) },
      },
      { provider: this.name, fetch: this.opts.fetch, timeoutMs: this.opts.timeoutMs ?? 180_000, signal },
    );
    let audio = res.data;
    let mime = res.contentType.split(';')[0]!.trim();
    let durationSec: number | undefined;
    let words: TtsResult['words'];
    let model = this.opts.model ?? 'http-tts';
    if (mime.includes('json')) {
      let json: HttpTtsJson;
      try {
        json = JSON.parse(Buffer.from(res.data).toString('utf8')) as HttpTtsJson;
      } catch (err) {
        throw new ProviderError(`${this.name}: invalid JSON`, { provider: this.name, kind: 'invalid_response', cause: err });
      }
      const b64 = json.audio ?? json.audio_base64;
      if (!b64) throw invalidResponse(this.name, 'JSON response without audio', json);
      audio = new Uint8Array(Buffer.from(b64, 'base64'));
      mime = json.mime ?? 'audio/wav';
      durationSec = json.duration;
      words = json.words;
      model = json.model ?? model;
    } else if (!mime.startsWith('audio/')) {
      throw invalidResponse(this.name, `unexpected content-type ${mime}`);
    }
    if (!audio.length) throw invalidResponse(this.name, 'empty audio');
    durationSec ??= await audioDuration(audio, mime, signal);
    const characters = [...text].length;
    const cost = this.opts.cost ?? lookupCost(DEFAULT_COST_TABLE, 'tts', this.name, model).cost;
    return { audio, mime, durationSec: round(durationSec), words, characters, provider: this.name, model, costUsd: costFor(cost, characters, durationSec) };
  }
}
