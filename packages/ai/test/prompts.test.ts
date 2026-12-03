import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  LlmTranslationProvider,
  buildDirectorPrompt,
  buildHighlightsPrompt,
  directorPlanSchema,
  extractJson,
  heuristicHighlights,
  readEmbeddedInput,
  runStructured,
  sanitizeDirectorPlan,
  sanitizeHighlights,
  sanitizeVideoScript,
  speakingTimeSec,
  summarizeTemplateCatalog,
  translateSegments,
  videoScriptSchema,
  type LlmInput,
  type LlmProvider,
  type LlmResult,
} from '../src/index';
import { CATALOG, TEMPLATE_METAS, transcriptSegments } from './fixtures';

/** LLM double that replies with queued texts and records inputs. */
class ScriptedLlm implements LlmProvider {
  readonly name = 'scripted';
  inputs: LlmInput[] = [];
  constructor(private readonly replies: (string | ((input: LlmInput) => string))[]) {}
  async complete(input: LlmInput): Promise<LlmResult> {
    this.inputs.push(input);
    const r = this.replies.shift();
    if (r === undefined) throw new Error('no more replies');
    const text = typeof r === 'function' ? r(input) : r;
    return { text, usage: { inputTokens: 100, outputTokens: 50 }, model: 'scripted-1', provider: this.name, costUsd: 0.0015 };
  }
}

describe('JSON extraction and structured calls', () => {
  it('extracts JSON from fences, prose and trailing commas', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('بفرمایید:\n```json\n{"a": [1,2,],}\n```')).toEqual({ a: [1, 2] });
    expect(extractJson('Here it is {"t": "x}y", "n": {"m": 2}} done')).toEqual({ t: 'x}y', n: { m: 2 } });
    expect(extractJson('no json here')).toBeUndefined();
  });

  it('validates with zod and repairs once', async () => {
    const schema = z.object({ title: z.string(), n: z.number() });
    const llm = new ScriptedLlm(['{"title": "x"}', '{"title": "x", "n": 3}']);
    const res = await runStructured(llm, { task: 'generic', system: 's', user: 'u', schema });
    expect(res.data).toEqual({ title: 'x', n: 3 });
    expect(res.attempts).toBe(2);
    expect(res.costUsd).toBeCloseTo(0.003, 6);
    expect(res.usage).toEqual({ inputTokens: 200, outputTokens: 100 });
    const repair = llm.inputs[1]!;
    expect(repair.messages).toHaveLength(3);
    expect(repair.messages[2]!.content).toMatch(/n:/);
    expect(repair.json).toBe(true);
    expect(repair.task).toBe('generic');
  });

  it('fails with invalid_response after the repair also fails; can send JSON schema', async () => {
    const llm = new ScriptedLlm(['nope', 'still nope']);
    await expect(runStructured(llm, { task: 'generic', system: 's', user: 'u', schema: z.object({ a: z.number() }), sendSchema: true })).rejects.toMatchObject({
      kind: 'invalid_response',
    });
    expect(llm.inputs[0]!.jsonSchema).toMatchObject({ type: 'object', properties: { a: { type: 'number' } } });
  });
});

describe('template catalog', () => {
  it('summarizes metadata and filters by aspect/premium', () => {
    expect(CATALOG.map((c) => c.id)).toEqual(['caption.karaoke-pop', 'scene.nowruz-sabzeh', 'scene.shop-sale', 'motion.title-pop']);
    const sq = summarizeTemplateCatalog(TEMPLATE_METAS, { aspect: '16:9' });
    expect(sq.map((c) => c.id)).not.toContain('scene.nowruz-sabzeh');
    const sale = CATALOG.find((c) => c.id === 'scene.shop-sale')!;
    expect(sale.params.find((p) => p.key === 'layout')!.options).toEqual(['center', 'top']);
  });
});

describe('smart director', () => {
  it('embeds the input so any model (and the mock) sees the catalog', () => {
    const { user, system } = buildDirectorPrompt({ brief: 'تبلیغ حراج', aspect: '9:16', targetDurationSec: 12, catalog: CATALOG });
    expect(system).toMatch(/templateId must be an id from the catalog/);
    expect(readEmbeddedInput(user)).toMatchObject({ brief: 'تبلیغ حراج', targetDurationSec: 12, catalog: expect.any(Array) });
  });

  it('sanitizes plans: unknown templates, param types, assets, timings', () => {
    const plan = directorPlanSchema.parse({
      title: 'حراج',
      scenes: [
        { templateId: 'scene.shop-sale', start: 0, duration: 8, params: { headline: 'حراج بزرگ پاییزه تا پنجاه درصد تخفیف ویژه', percent: 500, layout: 'diagonal', productImage: 'asset-x', extra: 1 } },
        { templateId: 'scene.unknown', start: 8, duration: 4, params: {} },
        { templateId: 'caption.karaoke-pop', start: 0, duration: 1, params: {} },
        { templateId: 'scene.nowruz-sabzeh', start: 3, duration: 30, params: { accent: 'javascript:alert(1)' }, assetId: 'not-mine' },
        { templateId: 'motion.title-pop', start: 100, duration: 5, params: { bold: 'false', text: 'سلام' } },
      ],
    });
    const { plan: out, durationSec, warnings } = sanitizeDirectorPlan(plan, { catalog: CATALOG, assets: [{ id: 'asset-img', kind: 'image' }], targetDurationSec: 20 });
    expect(warnings).toContain('unknown template scene.unknown');
    expect(out.captionStyleId).toBe('caption.karaoke-pop');
    const [sale, nowruz, motion] = out.scenes;
    expect(sale).toMatchObject({ templateId: 'scene.shop-sale', start: 0, duration: 8 });
    expect(sale!.params).toEqual({ headline: 'حراج بزرگ پاییزه تا پنجاه درصد تخفیف ویژه'.slice(0, 30), percent: 90, layout: 'center', productImage: '' });
    expect(nowruz).toMatchObject({ templateId: 'scene.nowruz-sabzeh', start: 8, duration: 17, assetId: null });
    expect(nowruz!.params.accent).toBe('#16a34a');
    expect(motion!.templateId).toBe('motion.title-pop');
    expect(motion!.params).toEqual({ text: 'سلام', bold: false });
    expect(motion!.start + motion!.duration).toBeLessThanOrEqual(25);
    expect(durationSec).toBe(25);
  });

  it('falls back to a usable template when nothing valid remains', () => {
    const plan = directorPlanSchema.parse({ title: 'x', scenes: [{ templateId: 'nope', start: 0, duration: 3 }] });
    const res = sanitizeDirectorPlan(plan, { catalog: CATALOG, targetDurationSec: 10 });
    expect(res.plan.scenes).toHaveLength(1);
    expect(res.plan.scenes[0]!.templateId).toBe('scene.nowruz-sabzeh');
    expect(res.durationSec).toBe(10);
  });
});

describe('text to video script', () => {
  it('fits scene durations to voice-over and target, validates templates and images', () => {
    const script = videoScriptSchema.parse({
      title: 'کفش',
      scenes: [
        { voiceover: 'این کفش فوق‌العاده سبک و راحت است و برای پیاده‌روی روزانه ساخته شده است و دوام بالایی دارد', durationSec: 1, templateId: 'scene.shop-sale', imageIndex: 5, params: { percent: 30 } },
        { voiceover: 'همین حالا سفارش بده', durationSec: 2, templateId: 'caption.karaoke-pop', imageIndex: 0 },
      ],
      captionStyleId: 'scene.shop-sale',
      hashtags: ['خرید آنلاین', '#کفش'],
    });
    const res = sanitizeVideoScript(script, { catalog: CATALOG, targetDurationSec: 30, product: { url: 'u', title: 't', images: ['a'], sources: [] } });
    const [a, b] = res.script.scenes;
    expect(a!.durationSec).toBeGreaterThanOrEqual(speakingTimeSec(a!.voiceover) - 0.01);
    expect(a!.imageIndex).toBeNull();
    expect(a!.params).toEqual({ headline: 'حراج ویژه', percent: 30, layout: 'center', productImage: '' });
    expect(b!.templateId).toBeNull();
    expect(b!.imageIndex).toBe(0);
    expect(res.script.captionStyleId).toBeNull();
    expect(res.durationSec).toBeCloseTo(30, 0);
    expect(res.script.hashtags).toEqual(['#خرید_آنلاین', '#کفش']);
  });
});

describe('highlights', () => {
  const segments = transcriptSegments();
  const total = segments.at(-1)!.end;

  it('prompt lists timestamped transcript lines', () => {
    const { user } = buildHighlightsPrompt({ segments, durationSec: total, count: 2, targetDurationSec: 10 });
    expect(user).toContain('[0.00-2.50] سلام به همه دوستان عزیز');
  });

  it('snaps, de-overlaps, ranks and fills up with heuristics', () => {
    const clips = sanitizeHighlights(
      [
        { start: 3.1, end: 12, title: 'نکته', hook: '', score: 80, reason: '' },
        { start: 4, end: 9, title: 'تکراری', hook: '', score: 70, reason: '' },
        { start: 9999, end: 10000, title: 'خارج', hook: '', score: 99, reason: '' },
      ],
      { segments, durationSec: total, count: 3, targetDurationSec: 10, minDurationSec: 5, maxDurationSec: 15 },
    );
    expect(clips).toHaveLength(3);
    expect(clips[0]!.title).toBe('نکته');
    expect(clips[0]!.start).toBe(segments[1]!.start);
    for (let i = 0; i < clips.length; i++) {
      for (let j = i + 1; j < clips.length; j++) expect(clips[i]!.start < clips[j]!.end && clips[j]!.start < clips[i]!.end).toBe(false);
      expect(clips[i]!.end - clips[i]!.start).toBeLessThanOrEqual(15 * 1.2);
    }
  });

  it('heuristic scores question/number/hook-word windows higher', () => {
    const top = heuristicHighlights({ segments, durationSec: total, count: 1, targetDurationSec: 8 })[0]!;
    expect(top.score).toBeGreaterThan(20);
    expect(top.end - top.start).toBeGreaterThanOrEqual(4);
  });
});

describe('LLM translation', () => {
  it('batches lines, checks indexes, retries missing lines and preserves timing', async () => {
    const segments = transcriptSegments().slice(0, 3);
    let call = 0;
    const llm = new ScriptedLlm([
      (input) => {
        call++;
        expect(input.task).toBe('translate');
        const data = readEmbeddedInput(input.messages[0]!.content) as { texts: string[] };
        // first call: drop the last line
        return JSON.stringify({ translations: data.texts.slice(0, -1).map((t, i) => ({ i, text: `EN(${t.length})` })) });
      },
      (input) => {
        call++;
        const data = readEmbeddedInput(input.messages[0]!.content) as { texts: string[] };
        expect(data.texts).toHaveLength(1);
        return JSON.stringify({ translations: [{ i: 0, text: 'last line' }] });
      },
    ]);
    const res = await translateSegments(new LlmTranslationProvider(llm), segments, 'fa', 'en');
    expect(call).toBe(2);
    expect(res.segments.map((s) => s.words.map((w) => w.text).join(' '))).toEqual([`EN(${'سلام به همه دوستان عزیز'.length})`, expect.stringMatching(/^EN/), 'last line']);
    expect(res.segments.map((s) => [s.id, s.start, s.end])).toEqual(segments.map((s) => [s.id, s.start, s.end]));
    expect(res.costUsd).toBeCloseTo(0.003, 6);
    expect(res.provider).toBe('scripted');
  });

  it('identity for same language; error when lines stay missing', async () => {
    const t = new LlmTranslationProvider(new ScriptedLlm([]));
    expect((await t.translate({ texts: ['a'], source: 'fa', target: 'fa' })).texts).toEqual(['a']);
    const bad = new LlmTranslationProvider(new ScriptedLlm(['{"translations": []}', '{"translations": []}']));
    await expect(bad.translate({ texts: ['سلام'], source: 'fa', target: 'en' })).rejects.toMatchObject({ kind: 'invalid_response' });
  });
});
