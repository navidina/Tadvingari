import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ZWNJ } from '@tadvingari/shared';
import {
  AnthropicLlmProvider,
  AsyncHttpVideoProvider,
  HttpBgRemovalProvider,
  HttpTtsProvider,
  OpenAiCompatibleImageProvider,
  OpenAiCompatibleLlmProvider,
  OpenAiCompatibleSttProvider,
  OpenAiCompatibleTtsProvider,
  WhisperServiceSttProvider,
  closestSize,
  concatWav,
  encodePng,
  encodeWav,
  splitForTts,
  wavDurationSec,
} from '../src/index';
import { parseMultipart, sendJson, startFakeServer, tempDir, writeSpeechLikeWav, type FakeServer, type Handler } from './helpers';

let dir: string;
let cleanup: () => Promise<void>;
let audioFile: string;
let server: FakeServer | null = null;

beforeAll(async () => {
  ({ dir, cleanup } = await tempDir());
  audioFile = await writeSpeechLikeWav(path.join(dir, 'a.wav'), 2, [{ start: 0.2, end: 1.8 }]);
});
afterAll(async () => cleanup());
afterEach(async () => {
  await server?.close();
  server = null;
});

async function serve(handler: Handler): Promise<FakeServer> {
  server = await startFakeServer(handler);
  return server;
}

const wav = (sec: number) => encodeWav(new Int16Array(Math.round(sec * 8000)), 8000);

describe('STT adapters', () => {
  it('whisper-service: multipart request, word timings, Persian normalization, cost', async () => {
    const s = await serve((req, res) => {
      if (req.url === '/health') return sendJson(res, 200, { ok: true, model: 'large-v3', device: 'cpu' });
      sendJson(res, 200, {
        language: 'fa',
        duration: 120,
        model: 'large-v3',
        words: [
          { text: ' سلام', start: 0.0, end: 0.4, probability: 0.98 },
          { text: 'مي', start: 0.5, end: 0.6, probability: 0.9 },
          { text: 'خواهم', start: 0.6, end: 1.0, probability: 0.8 },
          { text: 'بگويم.', start: 1.0, end: 1.4, probability: 0.7 },
        ],
        segments: [{ start: 0, end: 1.4, text: 'سلام می خواهم بگویم.' }],
      });
    });
    const stt = new WhisperServiceSttProvider({ baseUrl: s.url, cost: { perMinute: 0.002 } });
    const res = await stt.transcribe({ filePath: audioFile, language: 'fa', prompt: 'تدوین‌گر' });
    const req = s.requests[0]!;
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/transcribe');
    const mp = parseMultipart(req);
    expect(mp.fields.language).toEqual(['fa']);
    expect(mp.fields.vad).toEqual(['true']);
    expect(mp.fields.initial_prompt).toEqual(['تدوین‌گر']);
    expect(mp.files.file!.filename).toBe('a.wav');
    expect(mp.files.file!.data.subarray(0, 4).toString()).toBe('RIFF');

    const words = res.segments.flatMap((x) => x.words);
    expect(words.map((w) => w.text)).toEqual(['سلام', `می${ZWNJ}خواهم`, 'بگویم.']);
    expect(words[1]).toMatchObject({ start: 0.5, end: 1, confidence: 0.8 });
    expect(res).toMatchObject({ provider: 'whisper-service', model: 'large-v3', durationSec: 120, costUsd: 0.004, language: 'fa' });
    expect(await stt.health()).toEqual({ ok: true, model: 'large-v3', device: 'cpu' });
  });

  it('openai-compatible: verbose_json with word granularity; maps language names', async () => {
    const s = await serve((_req, res) =>
      sendJson(res, 200, {
        language: 'persian',
        duration: 30,
        text: 'سلام دنیا',
        words: [
          { word: 'سلام', start: 0, end: 0.5 },
          { word: 'دنیا', start: 0.6, end: 1 },
        ],
      }),
    );
    const stt = new OpenAiCompatibleSttProvider({ baseUrl: `${s.url}/v1`, apiKey: 'sk-test', model: 'whisper-1' });
    const res = await stt.transcribe({ filePath: audioFile, language: 'fa' });
    const req = s.requests[0]!;
    expect(req.url).toBe('/v1/audio/transcriptions');
    expect(req.headers.authorization).toBe('Bearer sk-test');
    const mp = parseMultipart(req);
    expect(mp.fields.model).toEqual(['whisper-1']);
    expect(mp.fields.response_format).toEqual(['verbose_json']);
    expect(mp.fields['timestamp_granularities[]']).toEqual(['word', 'segment']);
    expect(res.text).toBe('سلام دنیا');
    expect(res.language).toBe('fa');
    expect(res.costUsd).toBeCloseTo(0.003, 6); // 30 s × $0.006/min
  });

  it('falls back to segment text when a server returns no word timestamps', async () => {
    const s = await serve((_req, res) => sendJson(res, 200, { duration: 4, segments: [{ start: 1, end: 3, text: 'یک دو سه' }] }));
    const res = await new OpenAiCompatibleSttProvider({ baseUrl: s.url }).transcribe({ filePath: audioFile, language: 'fa' });
    const words = res.segments.flatMap((x) => x.words);
    expect(words.map((w) => w.text)).toEqual(['یک', 'دو', 'سه']);
    expect(words[0]!.start).toBe(1);
    expect(words[2]!.end).toBe(3);
  });

  it('maps HTTP errors to provider error kinds', async () => {
    const s = await serve((req, res) => {
      res.statusCode = req.headers.authorization ? 403 : 401;
      res.end('{"error":"nope"}');
    });
    await expect(new OpenAiCompatibleSttProvider({ baseUrl: s.url, apiKey: 'k' }).transcribe({ filePath: audioFile, language: 'fa' })).rejects.toMatchObject({
      kind: 'blocked',
      status: 403,
    });
    await expect(new OpenAiCompatibleSttProvider({ baseUrl: s.url }).transcribe({ filePath: audioFile, language: 'fa' })).rejects.toMatchObject({ kind: 'auth' });
    await expect(new WhisperServiceSttProvider({ baseUrl: 'http://127.0.0.1:1' }).transcribe({ filePath: audioFile, language: 'fa' })).rejects.toMatchObject({ kind: 'unavailable' });
  });
});

describe('LLM adapters', () => {
  it('Anthropic Messages API: headers, body, text blocks, usage cost', async () => {
    const s = await serve((_req, res) =>
      sendJson(res, 200, {
        id: 'msg_1',
        model: 'claude-sonnet-5-5',
        content: [
          { type: 'thinking', thinking: '' },
          { type: 'text', text: '{"ok":' },
          { type: 'text', text: 'true}' },
        ],
        stop_reason: 'end_turn',
        usage: { input_tokens: 1000, output_tokens: 500 },
      }),
    );
    const llm = new AnthropicLlmProvider({ baseUrl: s.url, apiKey: 'ak', model: 'claude-sonnet-5-5', structuredOutputs: true, effort: 'low' });
    const res = await llm.complete({ system: 'sys', messages: [{ role: 'user', content: 'سلام' }], json: true, jsonSchema: { type: 'object' }, temperature: 0.2, maxTokens: 300 });
    const req = s.requests[0]!;
    expect(req.url).toBe('/v1/messages');
    expect(req.headers['x-api-key']).toBe('ak');
    expect(req.headers['anthropic-version']).toBe('2023-06-01');
    const body = JSON.parse(req.body.toString()) as Record<string, unknown>;
    expect(body).toMatchObject({ model: 'claude-sonnet-5-5', max_tokens: 300, messages: [{ role: 'user', content: 'سلام' }], output_config: { effort: 'low', format: { type: 'json_schema', schema: { type: 'object' } } } });
    expect(body.system).toMatch(/^sys\n\nRespond with a single JSON object/);
    expect(body).not.toHaveProperty('temperature');
    expect(res).toMatchObject({ text: '{"ok":true}', provider: 'anthropic', model: 'claude-sonnet-5-5', usage: { inputTokens: 1000, outputTokens: 500 } });
    expect(res.costUsd).toBeCloseTo(1000 * 2e-6 + 500 * 10e-6, 9);
  });

  it('Anthropic refusal and missing key', async () => {
    const s = await serve((_req, res) => sendJson(res, 200, { content: [], stop_reason: 'refusal', stop_details: { category: 'cyber' } }));
    await expect(new AnthropicLlmProvider({ baseUrl: s.url, apiKey: 'k', model: 'm' }).complete({ messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({ kind: 'refused' });
    expect(() => new AnthropicLlmProvider({ baseUrl: s.url, model: 'm' })).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('OpenAI-compatible chat completions: json mode, usage, gateway name', async () => {
    const s = await serve((_req, res) =>
      sendJson(res, 200, { model: 'gpt-4o-mini-2024', choices: [{ message: { content: '{"a":1}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 2000, completion_tokens: 100 } }),
    );
    const llm = new OpenAiCompatibleLlmProvider({ baseUrl: `${s.url}/v1`, apiKey: 'sk', model: 'gpt-4o-mini', providerName: 'avalai', maxTokensField: 'max_completion_tokens' });
    const res = await llm.complete({ system: 'sys', messages: [{ role: 'user', content: 'q' }], json: true, temperature: 0.3, maxTokens: 100 });
    const body = JSON.parse(s.requests[0]!.body.toString()) as Record<string, unknown>;
    expect(s.requests[0]!.url).toBe('/v1/chat/completions');
    expect(body).toMatchObject({
      model: 'gpt-4o-mini',
      max_completion_tokens: 100,
      temperature: 0.3,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system' }, { role: 'user', content: 'q' }],
    });
    expect(res).toMatchObject({ text: '{"a":1}', provider: 'avalai', model: 'gpt-4o-mini-2024' });
    expect(res.costUsd).toBeCloseTo(2000 * 0.15e-6 + 100 * 0.6e-6, 9);
  });

  it('OpenAI-compatible: content filter → refused; garbage → invalid_response; timeout', async () => {
    let mode = 'filter';
    const s = await serve(async (_req, res) => {
      if (mode === 'filter') return sendJson(res, 200, { choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] });
      if (mode === 'garbage') {
        res.writeHead(200, { 'content-type': 'text/html' });
        return res.end('<html>');
      }
      await new Promise((r) => setTimeout(r, 500));
      sendJson(res, 200, {});
    });
    const llm = new OpenAiCompatibleLlmProvider({ baseUrl: s.url, model: 'x', timeoutMs: 100 });
    await expect(llm.complete({ messages: [{ role: 'user', content: 'q' }] })).rejects.toMatchObject({ kind: 'refused' });
    mode = 'garbage';
    await expect(llm.complete({ messages: [{ role: 'user', content: 'q' }] })).rejects.toMatchObject({ kind: 'invalid_response' });
    mode = 'slow';
    await expect(llm.complete({ messages: [{ role: 'user', content: 'q' }] })).rejects.toMatchObject({ kind: 'timeout' });
    const ctrl = new AbortController();
    const p = llm.complete({ messages: [{ role: 'user', content: 'q' }] }, ctrl.signal);
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ kind: 'aborted' });
  });
});

describe('TTS adapters', () => {
  it('splits long text at sentence boundaries', () => {
    const chunks = splitForTts('جملهٔ اول. جملهٔ دوم! جملهٔ سوم؟', 12);
    expect(chunks).toEqual(['جملهٔ اول.', 'جملهٔ دوم!', 'جملهٔ سوم؟']);
    expect(concatWav([wav(1), wav(0.5)]) && wavDurationSec(concatWav([wav(1), wav(0.5)])!)).toBeCloseTo(1.5, 3);
  });

  it('OpenAI-compatible /audio/speech: voice mapping, WAV duration, chunked synthesis', async () => {
    const s = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'audio/wav' });
      res.end(Buffer.from(wav(1)));
    });
    const tts = new OpenAiCompatibleTtsProvider({ baseUrl: s.url, apiKey: 'k', model: 'tts-1' });
    const longText = `${'سلام. '.repeat(700)}پایان`;
    const res = await tts.synthesize({ text: longText, language: 'fa', voice: 'fa-arash', speed: 1.2 });
    expect(s.requests.length).toBe(2);
    const body = JSON.parse(s.requests[0]!.body.toString()) as Record<string, unknown>;
    expect(body).toMatchObject({ model: 'tts-1', voice: 'onyx', response_format: 'wav', speed: 1.2 });
    expect(s.requests[0]!.url).toBe('/audio/speech');
    expect(res.durationSec).toBeCloseTo(2, 2);
    expect(res.characters).toBe([...longText.trim()].length);
    expect(res.costUsd).toBeCloseTo((res.characters / 1e6) * 15, 9);
  });

  it('generic HTTP TTS: raw audio or JSON with base64 + word timings', async () => {
    let asJson = false;
    const s = await serve((_req, res) => {
      if (!asJson) {
        res.writeHead(200, { 'content-type': 'audio/wav' });
        return res.end(Buffer.from(wav(0.75)));
      }
      sendJson(res, 200, { audio: Buffer.from(wav(2)).toString('base64'), mime: 'audio/wav', duration: 2, words: [{ text: 'سلام', start: 0, end: 0.5 }], model: 'vits-fa' });
    });
    const tts = new HttpTtsProvider({ baseUrl: s.url });
    const raw = await tts.synthesize({ text: 'سلام', language: 'fa', voice: 'fa-mina' });
    expect(raw).toMatchObject({ mime: 'audio/wav', provider: 'http' });
    expect(raw.durationSec).toBeCloseTo(0.75, 2);
    expect(JSON.parse(s.requests[0]!.body.toString())).toMatchObject({ text: 'سلام', language: 'fa', voice: 'fa-mina', format: 'wav' });
    expect(s.requests[0]!.url).toBe('/synthesize');
    asJson = true;
    const json = await tts.synthesize({ text: 'سلام', language: 'fa' });
    expect(json).toMatchObject({ durationSec: 2, model: 'vits-fa', words: [{ text: 'سلام', start: 0, end: 0.5 }] });
  });
});

describe('image, video and background-removal adapters', () => {
  const png = encodePng(2, 3, new Uint8Array(2 * 3 * 4).fill(255));

  it('picks the closest supported size', () => {
    expect(closestSize(1080, 1920, ['1024x1024', '1024x1792', '1792x1024']).size).toBe('1024x1792');
    expect(closestSize(1920, 1080, ['1024x1024', '1024x1536', '1536x1024']).size).toBe('1536x1024');
    expect(closestSize(500, 500, ['256x256', '1024x1024']).size).toBe('1024x1024');
  });

  it('OpenAI-compatible images: one request per image for dall-e-3, b64 and URL outputs', async () => {
    const s = await serve((req, res) => {
      if (req.url === '/file.png') {
        res.writeHead(200, { 'content-type': 'image/png' });
        return res.end(Buffer.from(png));
      }
      const n = (JSON.parse(req.body.toString()) as { n: number }).n;
      sendJson(res, 200, { data: Array.from({ length: n }, (_, i) => (i % 2 ? { url: `${server!.url}/file.png` } : { b64_json: Buffer.from(png).toString('base64') })) });
    });
    const d3 = new OpenAiCompatibleImageProvider({ baseUrl: s.url, apiKey: 'k', model: 'dall-e-3' });
    const res = await d3.generate({ prompt: 'گل', width: 1080, height: 1920, count: 2, style: 'watercolor' });
    expect(s.requests.filter((r) => r.url === '/images/generations')).toHaveLength(2);
    const body = JSON.parse(s.requests[0]!.body.toString()) as Record<string, unknown>;
    expect(body).toMatchObject({ model: 'dall-e-3', n: 1, size: '1024x1792', response_format: 'b64_json' });
    expect(body.prompt).toContain('Style: watercolor');
    expect(res.images[0]).toMatchObject({ mime: 'image/png', width: 2, height: 3 });
    expect(res.costUsd).toBeCloseTo(0.08, 6);

    const gi = new OpenAiCompatibleImageProvider({ baseUrl: s.url, model: 'gpt-image-1' });
    const r2 = await gi.generate({ prompt: 'x', width: 100, height: 100, count: 2 });
    const last = s.requests.filter((r) => r.url === '/images/generations').at(-1)!;
    const b2 = JSON.parse(last.body.toString()) as Record<string, unknown>;
    expect(b2).toMatchObject({ n: 2, size: '1024x1024' });
    expect(b2).not.toHaveProperty('response_format');
    expect(r2.images).toHaveLength(2);
    expect(s.requests.some((r) => r.url === '/file.png')).toBe(true);
  });

  it('async video: submit, poll until done, download; failures surface', async () => {
    let polls = 0;
    const s = await serve((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/generations') return sendJson(res, 200, { id: 'job 1', status: 'queued' });
      if (req.url === '/v1/generations/job%201') {
        polls++;
        return sendJson(res, 200, polls < 3 ? { id: 'job 1', status: 'running', progress: polls * 30 } : { id: 'job 1', status: 'succeeded', video_url: `${server!.url}/out.mp4`, duration: 5 });
      }
      if (req.url === '/v1/generations/bad') return sendJson(res, 200, { status: 'failed', error: { message: 'nsfw' } });
      if (req.url === '/out.mp4') {
        res.writeHead(200, { 'content-type': 'video/mp4' });
        return res.end(Buffer.from('fake-mp4-bytes'));
      }
      res.statusCode = 404;
      res.end();
    });
    const vg = new AsyncHttpVideoProvider({ baseUrl: `${s.url}/v1`, apiKey: 'k', pollIntervalMs: 5, cost: { perSecond: 0.05 } });
    expect(vg.estimateCostUsd({ durationSec: 10, width: 720, height: 1280 })).toBeCloseTo(0.5, 6);
    const res = await vg.generate({ prompt: 'دریا', durationSec: 5, width: 720, height: 1280, image: { data: png, mime: 'image/png' } });
    expect(Buffer.from(res.video).toString()).toBe('fake-mp4-bytes');
    expect(res.durationSec).toBe(5);
    expect(res.costUsd).toBeCloseTo(0.25, 6);
    expect(polls).toBe(3);
    const submit = JSON.parse(s.requests[0]!.body.toString()) as { image: { data: string; mime: string }; prompt: string };
    expect(submit).toMatchObject({ prompt: 'دریا', duration: 5, width: 720, height: 1280, image: { mime: 'image/png' } });
    expect(Buffer.from(submit.image.data, 'base64').equals(Buffer.from(png))).toBe(true);

    const s2 = await startFakeServer((req, res) => (req.method === 'POST' ? sendJson(res, 200, { id: 'x', status: 'failed', error: 'quota' }) : sendJson(res, 404, {})));
    await expect(new AsyncHttpVideoProvider({ baseUrl: s2.url, pollIntervalMs: 1 }).generate({ prompt: 'p', durationSec: 5, width: 2, height: 2 })).rejects.toThrow(/failed: quota/);
    await s2.close();
  });

  it('background removal (rembg-compatible): multipart upload, PNG validation', async () => {
    let reply: Buffer = Buffer.from(png);
    const s = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(reply);
    });
    const bg = new HttpBgRemovalProvider({ baseUrl: s.url });
    const res = await bg.removeBackground({ image: png, mime: 'image/png' });
    expect(res.mime).toBe('image/png');
    expect(s.requests[0]!.url).toBe('/api/remove');
    expect(parseMultipart(s.requests[0]!).files.file!.data.equals(Buffer.from(png))).toBe(true);
    expect(res.costUsd).toBeCloseTo(0.0005, 9);
    reply = Buffer.from('<html>error</html>');
    await expect(bg.removeBackground({ image: png, mime: 'image/png' })).rejects.toMatchObject({ kind: 'invalid_response' });
  });
});
