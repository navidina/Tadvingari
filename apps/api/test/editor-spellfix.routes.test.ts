import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp, type TestUser } from './helpers';

/*
 * POST /v1/ai/spellfix — LLM proofreading of caption words from the editor (mock LLM provider).
 * Only texts come back, indexed into the request, so the editor keeps word timings.
 */

let t: TestApp;
let user: TestUser;

beforeAll(async () => {
  t = await createTestApp('spellfix');
  user = await t.createUser();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('POST /v1/ai/spellfix', () => {
  it('returns only the corrected words with their indexes', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/v1/ai/spellfix',
      headers: t.auth(user),
      payload: { words: ['سلام', 'مرصی', 'از', 'اینستگرام', 'ميخوام'] },
    });
    expect(res.statusCode).toBe(200);
    const { corrections } = res.json() as { corrections: { index: number; text: string }[] };
    const byIndex = new Map(corrections.map((c) => [c.index, c.text]));
    expect(byIndex.get(1)).toBe('مرسی');
    expect(byIndex.get(3)).toBe('اینستاگرام');
    expect(byIndex.get(4)).toBe('می‌خوام');
    expect(byIndex.has(0)).toBe(false);
    expect(byIndex.has(2)).toBe(false);
  });

  it('requires a signed-in user', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/v1/ai/spellfix', payload: { words: ['سلام'] } });
    expect(res.statusCode).toBe(401);
  });

  it('validates the body', async () => {
    const empty = await t.app.inject({ method: 'POST', url: '/v1/ai/spellfix', headers: t.auth(user), payload: { words: [] } });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.code).toBe('VALIDATION_ERROR');
    const merged = await t.app.inject({ method: 'POST', url: '/v1/ai/spellfix', headers: t.auth(user), payload: { words: ['x'.repeat(61)] } });
    expect(merged.statusCode).toBe(400);
  });
});
