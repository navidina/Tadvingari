import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '@tadvingari/shared';
import { createProviders, encodePng, generateDirectorPlan, parseProviderSpecs, type FetchLike } from '../src/index';
import { CATALOG } from './fixtures';
import { tempDir, writeSpeechLikeWav } from './helpers';

let dir: string;
let cleanup: () => Promise<void>;
beforeAll(async () => {
  ({ dir, cleanup } = await tempDir());
});
afterAll(async () => cleanup());

const env = (extra: Record<string, string> = {}) => loadEnv({ JWT_SECRET: 'x'.repeat(32), ...extra });

describe('parseProviderSpecs', () => {
  it('parses comma lists with optional models', () => {
    expect(parseProviderSpecs(' http , openai-compatible:tts-1-hd ,mock,')).toEqual([{ name: 'http' }, { name: 'openai-compatible', model: 'tts-1-hd' }, { name: 'mock' }]);
    expect(parseProviderSpecs('x:')).toEqual([{ name: 'x', model: undefined }]);
  });
});

describe('createProviders with the default (offline) env', () => {
  const ai = createProviders(env());

  it('registers a mock for every capability', () => {
    const ids = ai.router.health().map((h) => `${h.capability}:${h.id}`);
    expect(ids.sort()).toEqual(['bgRemoval:mock', 'imageGen:mock', 'llm:mock', 'stt:mock', 'translation:mock', 'tts:mock', 'videoGen:mock'].sort());
  });

  it('runs every capability end to end through the router and records costs', async () => {
    const audio = await writeSpeechLikeWav(path.join(dir, 'speech.wav'), 4, [
      { start: 0.3, end: 1.6 },
      { start: 2.2, end: 3.7 },
    ]);
    const stt = await ai.stt.transcribe({ filePath: audio, language: 'fa' });
    expect(stt.provider).toBe('mock');
    expect(stt.segments.length).toBeGreaterThan(0);

    const tts = await ai.tts.synthesize({ text: 'سلام به تدوین‌گر خوش آمدید', language: 'fa' });
    expect(Buffer.from(tts.audio).subarray(0, 4).toString()).toBe('RIFF');
    expect(ai.tts.listVoices('fa').map((v) => v.id)).toContain('fa-mina');

    const plan = await generateDirectorPlan(ai.llm, { brief: 'تبلیغ حراج پاییزه', aspect: '9:16', targetDurationSec: 12, catalog: CATALOG });
    expect(plan.plan.scenes.length).toBeGreaterThan(0);
    expect(plan.provider).toBe('mock');

    const tr = await ai.translation.translate({ texts: ['سلام'], source: 'fa', target: 'en' });
    expect(tr.texts).toHaveLength(1);

    const img = await ai.imageGen.generate({ prompt: 'گل', width: 64, height: 64, count: 1 });
    expect(img.images[0]!.mime).toBe('image/png');

    const bg = await ai.bgRemoval.removeBackground({ image: encodePng(8, 8, new Uint8Array(8 * 8 * 4).fill(200)), mime: 'image/png' });
    expect(bg.mime).toBe('image/png');

    const totals = ai.router.costs();
    for (const cap of ['stt', 'tts', 'llm', 'translation', 'imageGen', 'bgRemoval']) {
      expect(totals.find((t) => t.capability === cap && t.provider === 'mock')?.calls, cap).toBeGreaterThanOrEqual(1);
    }
  }, 60_000);
});

describe('createProviders with real providers', () => {
  it('builds real adapters, adds the other LLM vendor as fallback and keeps mock fallback-only', () => {
    const ai = createProviders(
      env({
        STT_PROVIDER: 'whisper-service',
        WHISPER_SERVICE_URL: 'http://whisper:8001',
        STT_OPENAI_BASE_URL: 'https://stt.example.com/v1',
        LLM_PROVIDER: 'anthropic',
        ANTHROPIC_API_KEY: 'ak',
        OPENAI_API_KEY: 'ok',
        TTS_PROVIDER: 'mock,openai-compatible:tts-1-hd',
        TRANSLATION_PROVIDER: 'llm',
        IMAGE_PROVIDER: 'openai-compatible:gpt-image-1',
        VIDEO_PROVIDER: 'http-async:kling',
        VIDEO_API_URL: 'https://video.example.com',
        BG_REMOVAL_PROVIDER: 'http',
        BG_REMOVAL_API_URL: 'http://rembg:7000',
      }),
    );
    expect(ai.router.plan('stt').map((c) => c.id)).toEqual(['whisper-service', 'openai-compatible']);
    expect(ai.router.candidates('llm').map((p) => p.name).sort()).toEqual(['anthropic', 'openai-compatible']);
    expect(ai.router.plan('tts').map((c) => c.id)).toEqual(['openai-compatible', 'mock']);
    expect(ai.router.plan('tts').at(-1)!.fallbackOnly).toBe(true);
    expect(ai.router.plan('translation').map((c) => c.id)).toEqual(['llm-translation']);
    expect(ai.router.plan('imageGen')[0]!.model).toBe('gpt-image-1');
    expect(ai.router.plan('videoGen')[0]).toMatchObject({ id: 'http-async', model: 'kling' });
    expect(ai.router.plan('bgRemoval')[0]!.id).toBe('http');
  });

  it('reports configuration errors clearly', () => {
    expect(() => createProviders(env({ TTS_PROVIDER: 'espeak' }))).toThrow(/unknown TTS_PROVIDER 'espeak'/);
    expect(() => createProviders(env({ TTS_PROVIDER: 'http' }))).toThrow(/TTS_BASE_URL is required/);
    expect(() => createProviders(env({ VIDEO_PROVIDER: 'http-async' }))).toThrow(/VIDEO_API_URL/);
    expect(() => createProviders(env({ BG_REMOVAL_PROVIDER: 'http' }))).toThrow(/BG_REMOVAL_API_URL/);
    expect(() => createProviders(env({ IMAGE_PROVIDER: ' , ' }))).toThrow(/no imageGen provider/);
    expect(() => createProviders(env({ LLM_PROVIDER: 'anthropic' }))).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('routes through injected fetch and falls back to the second LLM vendor when the first is blocked', async () => {
    const calls: string[] = [];
    const fetch: FetchLike = async (url) => {
      const u = String(url);
      calls.push(u);
      if (u.includes('anthropic')) return new Response('{"error":"forbidden region"}', { status: 403, headers: { 'content-type': 'application/json' } });
      return Response.json({ model: 'gpt-4o-mini', choices: [{ message: { content: 'سلام' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } });
    };
    const fallbacks: string[] = [];
    const ai = createProviders(env({ LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'ak', OPENAI_API_KEY: 'ok' }), {
      fetch,
      router: { onFallback: (_c, id) => fallbacks.push(id) },
      // force anthropic first regardless of price
      defaults: { llm: { tier: 'best' } },
      costTable: { 'llm:openai-compatible:gpt-4o-mini': { quality: 3, cost: { perMillionInputTokens: 0.15, perMillionOutputTokens: 0.6 } } },
    });
    const res = await ai.llm.complete({ messages: [{ role: 'user', content: 'سلام' }] });
    expect(res).toMatchObject({ text: 'سلام', provider: 'openai-compatible' });
    expect(calls[0]).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[1]).toBe('https://api.openai.com/v1/chat/completions');
    expect(fallbacks).toEqual(['anthropic']);
    expect(ai.router.health().find((h) => h.id === 'anthropic')!.state).toBe('open');
  });
});
