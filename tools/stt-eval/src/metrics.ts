/*
 * Scoring: per-sample WER/CER, corpus-level aggregation, bootstrap confidence intervals,
 * paired provider comparison, per-tag breakdown, word-timing drift and top confusions.
 */
import { addCounts, align, editCounts, errorCount, errorRate, ZERO_COUNTS, type EditCounts } from './align';
import type { Dataset, SampleMeta, TimedWord, Transcript } from './dataset';
import { normalizeForScoring, tokenize, type ScoringNormalizeOptions } from './normalize';

export interface TimingStats {
  /** Number of correctly recognized words with timings on both sides. */
  matchedWords: number;
  meanAbsStartMs: number;
  p90AbsStartMs: number;
  meanAbsEndMs: number;
}

export interface SampleScore {
  id: string;
  provider: string;
  /** No hypothesis file: scored as an empty transcript (every reference word deleted). */
  missing: boolean;
  word: EditCounts;
  char: EditCounts;
  wer: number;
  cer: number;
  timing: TimingStats | null;
  substitutions: Array<{ ref: string; hyp: string }>;
  normalizedRef: string;
  normalizedHyp: string;
}

export interface GroupScore {
  samples: number;
  wer: number;
  cer: number;
}

export interface ProviderSummary {
  provider: string;
  samples: number;
  missing: number;
  word: EditCounts;
  char: EditCounts;
  /** Corpus WER = Σ errors / Σ reference words. */
  wer: number;
  cer: number;
  meanWer: number;
  medianWer: number;
  p90Wer: number;
  /** 95 % bootstrap interval of the corpus WER (resampling samples). */
  werCi95: [number, number];
  timing: TimingStats | null;
  /** tag key → tag value → score */
  byTag: Record<string, Record<string, GroupScore>>;
  topSubstitutions: Array<{ ref: string; hyp: string; count: number }>;
}

export interface PairwiseComparison {
  a: string;
  b: string;
  /** Samples where a has strictly lower WER than b. */
  aWins: number;
  bWins: number;
  ties: number;
  /** Corpus WER(a) − WER(b) and its 95 % paired-bootstrap interval. */
  delta: number;
  deltaCi95: [number, number];
  /** True when the interval excludes 0. */
  significant: boolean;
}

export interface EvaluateOptions {
  normalize?: ScoringNormalizeOptions;
  /** Bootstrap resamples (default 1000; 0 disables intervals). */
  bootstrap?: number;
  /** RNG seed so reports are reproducible (default 1405). */
  seed?: number;
  /** Top substitution pairs listed per provider (default 10). */
  topConfusions?: number;
}

export interface EvaluationResult {
  datasetRoot: string;
  sampleCount: number;
  totalRefWords: number;
  totalAudioSec: number | null;
  samples: SampleMeta[];
  options: Required<Pick<EvaluateOptions, 'bootstrap' | 'seed'>> & { normalize: ScoringNormalizeOptions };
  /** Sorted by corpus WER ascending (best first). */
  providers: ProviderSummary[];
  scores: SampleScore[];
  pairwise: PairwiseComparison[];
}

/** Deterministic PRNG (mulberry32). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Linear-interpolated percentile (p in 0..100) of an unsorted list. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (rank - lo);
}

interface TimedToken {
  text: string;
  start: number;
  end: number;
}

function timedTokens(words: readonly TimedWord[], opts: ScoringNormalizeOptions): TimedToken[] {
  const out: TimedToken[] = [];
  for (const w of words) for (const t of tokenize(normalizeForScoring(w.text, opts))) out.push({ text: t, start: w.start, end: w.end });
  return out;
}

function timingStats(ref: readonly TimedWord[], hyp: readonly TimedWord[], opts: ScoringNormalizeOptions): { starts: number[]; ends: number[] } {
  const pairs = align(timedTokens(ref, opts), timedTokens(hyp, opts), (a, b) => a.text === b.text);
  const starts: number[] = [];
  const ends: number[] = [];
  for (const p of pairs) {
    if (p.op !== 'hit' || !p.ref || !p.hyp) continue;
    starts.push(Math.abs(p.hyp.start - p.ref.start) * 1000);
    ends.push(Math.abs(p.hyp.end - p.ref.end) * 1000);
  }
  return { starts, ends };
}

function summarizeTiming(starts: number[], ends: number[]): TimingStats | null {
  if (starts.length === 0) return null;
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  return { matchedWords: starts.length, meanAbsStartMs: mean(starts), p90AbsStartMs: percentile(starts, 90), meanAbsEndMs: mean(ends) };
}

/** Score one hypothesis against its reference. */
export function scoreSample(
  id: string,
  provider: string,
  ref: Transcript,
  hyp: Transcript | undefined,
  normalize: ScoringNormalizeOptions = {},
): SampleScore & { timingRaw: { starts: number[]; ends: number[] } } {
  const normalizedRef = normalizeForScoring(ref.text, normalize);
  const normalizedHyp = hyp ? normalizeForScoring(hyp.text, normalize) : '';
  const refWords = tokenize(normalizedRef);
  const hypWords = tokenize(normalizedHyp);
  const pairs = align(refWords, hypWords);
  const word = editCounts(refWords, hypWords);
  const char = editCounts(Array.from(normalizedRef), Array.from(normalizedHyp));
  const substitutions = pairs.filter((p) => p.op === 'sub').map((p) => ({ ref: p.ref!, hyp: p.hyp! }));
  const timingRaw = ref.words && hyp?.words ? timingStats(ref.words, hyp.words, normalize) : { starts: [], ends: [] };
  return {
    id,
    provider,
    missing: hyp === undefined,
    word,
    char,
    wer: errorRate(word),
    cer: errorRate(char),
    timing: summarizeTiming(timingRaw.starts, timingRaw.ends),
    substitutions,
    normalizedRef,
    normalizedHyp,
    timingRaw,
  };
}

function corpusRate(counts: readonly EditCounts[], idx: readonly number[]): number {
  let errors = 0;
  let n = 0;
  for (const i of idx) {
    errors += errorCount(counts[i]!);
    n += counts[i]!.refLength;
  }
  return n === 0 ? 0 : errors / n;
}

function bootstrapCi(counts: readonly EditCounts[], resamples: number, rng: () => number): [number, number] {
  const all = counts.map((_, i) => i);
  const point = corpusRate(counts, all);
  if (resamples <= 0 || counts.length === 0) return [point, point];
  const stats: number[] = [];
  const idx = new Array<number>(counts.length);
  for (let b = 0; b < resamples; b++) {
    for (let k = 0; k < counts.length; k++) idx[k] = Math.floor(rng() * counts.length);
    stats.push(corpusRate(counts, idx));
  }
  return [percentile(stats, 2.5), percentile(stats, 97.5)];
}

function pairedBootstrap(a: readonly EditCounts[], b: readonly EditCounts[], resamples: number, rng: () => number): [number, number] {
  const all = a.map((_, i) => i);
  const point = corpusRate(a, all) - corpusRate(b, all);
  if (resamples <= 0 || a.length === 0) return [point, point];
  const stats: number[] = [];
  const idx = new Array<number>(a.length);
  for (let r = 0; r < resamples; r++) {
    for (let k = 0; k < a.length; k++) idx[k] = Math.floor(rng() * a.length);
    stats.push(corpusRate(a, idx) - corpusRate(b, idx));
  }
  return [percentile(stats, 2.5), percentile(stats, 97.5)];
}

/** Score every provider in the dataset and build the comparison. */
export function evaluate(dataset: Dataset, options: EvaluateOptions = {}): EvaluationResult {
  const normalize = options.normalize ?? {};
  const bootstrap = options.bootstrap ?? 1000;
  const seed = options.seed ?? 1405;
  const topN = options.topConfusions ?? 10;
  const providers = [...dataset.hyps.keys()];
  const scores: SampleScore[] = [];
  const summaries: ProviderSummary[] = [];
  const perProviderCounts = new Map<string, EditCounts[]>();
  const perProviderWer = new Map<string, number[]>();

  for (const provider of providers) {
    const hyps = dataset.hyps.get(provider)!;
    let word = ZERO_COUNTS;
    let char = ZERO_COUNTS;
    const wordCounts: EditCounts[] = [];
    const wers: number[] = [];
    const starts: number[] = [];
    const ends: number[] = [];
    const confusions = new Map<string, { ref: string; hyp: string; count: number }>();
    const tagAcc = new Map<string, Map<string, { word: EditCounts; char: EditCounts; samples: number }>>();
    let missing = 0;

    for (const sample of dataset.samples) {
      const { timingRaw, ...score } = scoreSample(sample.id, provider, dataset.refs.get(sample.id)!, hyps.get(sample.id), normalize);
      scores.push(score);
      if (score.missing) missing++;
      word = addCounts(word, score.word);
      char = addCounts(char, score.char);
      wordCounts.push(score.word);
      wers.push(score.wer);
      starts.push(...timingRaw.starts);
      ends.push(...timingRaw.ends);
      for (const s of score.substitutions) {
        const key = `${s.ref}\u0000${s.hyp}`;
        const prev = confusions.get(key);
        if (prev) prev.count++;
        else confusions.set(key, { ...s, count: 1 });
      }
      for (const [k, v] of Object.entries(sample.tags)) {
        const byValue = tagAcc.get(k) ?? new Map();
        tagAcc.set(k, byValue);
        const acc = byValue.get(v) ?? { word: ZERO_COUNTS, char: ZERO_COUNTS, samples: 0 };
        byValue.set(v, { word: addCounts(acc.word, score.word), char: addCounts(acc.char, score.char), samples: acc.samples + 1 });
      }
    }

    const byTag: Record<string, Record<string, GroupScore>> = {};
    for (const [k, byValue] of [...tagAcc.entries()].sort(([x], [y]) => x.localeCompare(y))) {
      byTag[k] = {};
      for (const [v, acc] of [...byValue.entries()].sort(([x], [y]) => x.localeCompare(y))) {
        byTag[k]![v] = { samples: acc.samples, wer: errorRate(acc.word), cer: errorRate(acc.char) };
      }
    }

    perProviderCounts.set(provider, wordCounts);
    perProviderWer.set(provider, wers);
    summaries.push({
      provider,
      samples: dataset.samples.length,
      missing,
      word,
      char,
      wer: errorRate(word),
      cer: errorRate(char),
      meanWer: wers.length ? wers.reduce((s, x) => s + x, 0) / wers.length : 0,
      medianWer: percentile(wers, 50),
      p90Wer: percentile(wers, 90),
      werCi95: bootstrapCi(wordCounts, bootstrap, createRng(seed)),
      timing: summarizeTiming(starts, ends),
      byTag,
      topSubstitutions: [...confusions.values()].sort((x, y) => y.count - x.count || x.ref.localeCompare(y.ref)).slice(0, topN),
    });
  }

  summaries.sort((x, y) => x.wer - y.wer || x.cer - y.cer || x.provider.localeCompare(y.provider));

  const pairwise: PairwiseComparison[] = [];
  for (let i = 0; i < summaries.length; i++) {
    for (let j = i + 1; j < summaries.length; j++) {
      const a = summaries[i]!.provider;
      const b = summaries[j]!.provider;
      const wa = perProviderWer.get(a)!;
      const wb = perProviderWer.get(b)!;
      let aWins = 0;
      let bWins = 0;
      let ties = 0;
      for (let k = 0; k < wa.length; k++) {
        if (Math.abs(wa[k]! - wb[k]!) < 1e-12) ties++;
        else if (wa[k]! < wb[k]!) aWins++;
        else bWins++;
      }
      const ca = perProviderCounts.get(a)!;
      const cb = perProviderCounts.get(b)!;
      const all = ca.map((_, k) => k);
      const ci = pairedBootstrap(ca, cb, bootstrap, createRng(seed + i * 101 + j));
      pairwise.push({
        a,
        b,
        aWins,
        bWins,
        ties,
        delta: corpusRate(ca, all) - corpusRate(cb, all),
        deltaCi95: ci,
        significant: bootstrap > 0 && (ci[0] > 0 || ci[1] < 0),
      });
    }
  }

  const durations = dataset.samples.map((s) => s.durationSec);
  const totalAudioSec = durations.every((d): d is number => typeof d === 'number') && durations.length > 0 ? durations.reduce((s, d) => s + d, 0) : null;

  return {
    datasetRoot: dataset.root,
    sampleCount: dataset.samples.length,
    totalRefWords: [...dataset.refs.values()].reduce((s, r) => s + tokenize(normalizeForScoring(r.text, normalize)).length, 0),
    totalAudioSec,
    samples: dataset.samples,
    options: { bootstrap, seed, normalize },
    providers: summaries,
    scores,
    pairwise,
  };
}
