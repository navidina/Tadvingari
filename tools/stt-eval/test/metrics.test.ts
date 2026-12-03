import { describe, expect, it } from 'vitest';
import { align, countsFromAlignment, editCounts, errorRate } from '../src/align';
import type { Dataset } from '../src/dataset';
import { createRng, evaluate, percentile, scoreSample } from '../src/metrics';

const w = (s: string) => (s ? s.split(' ') : []);

describe('edit distance', () => {
  it('counts substitutions, deletions and insertions', () => {
    const c = editCounts(w('a b c d'), w('a x c d e'));
    expect(c).toMatchObject({ hits: 3, substitutions: 1, deletions: 0, insertions: 1, refLength: 4, hypLength: 5 });
    expect(errorRate(c)).toBeCloseTo(0.5);
  });

  it('handles empty sequences', () => {
    expect(editCounts([], [])).toMatchObject({ hits: 0, substitutions: 0, deletions: 0, insertions: 0 });
    expect(errorRate(editCounts(w('a b'), []))).toBe(1);
    expect(errorRate(editCounts([], w('a')))).toBe(1);
    expect(errorRate(editCounts([], []))).toBe(0);
  });

  it('can exceed 100 % with many insertions', () => {
    expect(errorRate(editCounts(w('a'), w('x y z')))).toBe(3);
  });

  it('rolling-row counts agree with the full backtrace on random sequences', () => {
    const rng = createRng(7);
    const alphabet = ['الف', 'ب', 'پ', 'ت', 'ث'];
    for (let t = 0; t < 200; t++) {
      const gen = () => Array.from({ length: Math.floor(rng() * 12) }, () => alphabet[Math.floor(rng() * alphabet.length)]!);
      const ref = gen();
      const hyp = gen();
      const a = editCounts(ref, hyp);
      const b = countsFromAlignment(align(ref, hyp));
      expect(a.substitutions + a.deletions + a.insertions).toBe(b.substitutions + b.deletions + b.insertions);
      expect(b.refLength).toBe(ref.length);
      expect(b.hypLength).toBe(hyp.length);
    }
  });

  it('returns an ordered alignment', () => {
    const pairs = align(w('من به خانه رفتم'), w('من خانه رفتیم'));
    expect(pairs.map((p) => p.op)).toEqual(['hit', 'del', 'hit', 'sub']);
  });
});

describe('scoreSample', () => {
  it('scores orthographic variants as correct', () => {
    const s = scoreSample('x', 'p', { text: 'می‌خواهیم کیف‌های جدید را ببینیم.' }, { text: 'مي خواهيم کيف هاي جديد را ببينيم' });
    expect(s.wer).toBe(0);
    expect(s.cer).toBe(0);
  });

  it('treats a missing hypothesis as all deletions', () => {
    const s = scoreSample('x', 'p', { text: 'یک دو سه' }, undefined);
    expect(s.missing).toBe(true);
    expect(s.word.deletions).toBe(3);
    expect(s.wer).toBe(1);
  });

  it('measures word timing drift on matched words', () => {
    const ref = { text: 'سلام دنیا', words: [ { text: 'سلام', start: 0, end: 0.5 }, { text: 'دنیا', start: 0.6, end: 1 } ] };
    const hyp = { text: 'سلام دنیا', words: [ { text: 'سلام', start: 0.1, end: 0.5 }, { text: 'دنیا', start: 0.9, end: 1.2 } ] };
    const s = scoreSample('x', 'p', ref, hyp);
    expect(s.timing?.matchedWords).toBe(2);
    expect(s.timing?.meanAbsStartMs).toBeCloseTo(200);
    expect(s.timing?.meanAbsEndMs).toBeCloseTo(100);
  });
});

describe('percentile & rng', () => {
  it('interpolates', () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([5], 90)).toBe(5);
    expect(percentile([], 50)).toBe(0);
  });
  it('is deterministic', () => {
    const a = createRng(3);
    const b = createRng(3);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});

function dataset(): Dataset {
  return {
    root: '/virtual',
    samples: [
      { id: 'a', tags: { noise: 'low' } },
      { id: 'b', tags: { noise: 'high' } },
    ],
    refs: new Map([
      ['a', { text: 'یک دو سه چهار' }],
      ['b', { text: 'پنج شش هفت هشت' }],
    ]),
    hyps: new Map([
      [
        'good',
        new Map([
          ['a', { text: 'یک دو سه چهار' }],
          ['b', { text: 'پنج شش هفت هشتم' }],
        ]),
      ],
      [
        'bad',
        new Map([['a', { text: 'یک سه' }]]),
      ],
    ]),
  };
}

describe('evaluate', () => {
  it('aggregates corpus WER and ranks providers', () => {
    const r = evaluate(dataset(), { bootstrap: 200, seed: 1 });
    expect(r.providers.map((p) => p.provider)).toEqual(['good', 'bad']);
    const good = r.providers[0]!;
    expect(good.wer).toBeCloseTo(1 / 8);
    expect(good.meanWer).toBeCloseTo((0 + 0.25) / 2);
    expect(good.byTag.noise).toEqual({ high: { samples: 1, wer: 0.25, cer: expect.any(Number) }, low: { samples: 1, wer: 0, cer: 0 } });
    expect(good.topSubstitutions).toEqual([{ ref: 'هشت', hyp: 'هشتم', count: 1 }]);
    const bad = r.providers[1]!;
    expect(bad.missing).toBe(1);
    expect(bad.wer).toBeCloseTo((2 + 4) / 8);
    expect(good.werCi95[0]).toBeLessThanOrEqual(good.wer);
    expect(good.werCi95[1]).toBeGreaterThanOrEqual(good.wer);
    expect(r.pairwise).toHaveLength(1);
    expect(r.pairwise[0]).toMatchObject({ a: 'good', b: 'bad', aWins: 2, bWins: 0, ties: 0 });
    expect(r.pairwise[0]!.delta).toBeCloseTo(1 / 8 - 6 / 8);
    expect(r.totalRefWords).toBe(8);
  });

  it('is reproducible for a fixed seed', () => {
    const a = evaluate(dataset(), { bootstrap: 300, seed: 9 });
    const b = evaluate(dataset(), { bootstrap: 300, seed: 9 });
    expect(a.providers.map((p) => p.werCi95)).toEqual(b.providers.map((p) => p.werCi95));
  });
});
