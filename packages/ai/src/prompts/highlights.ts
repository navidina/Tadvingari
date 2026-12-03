import { z } from 'zod';
import type { CaptionSegment } from '@tadvingari/shared';
import type { LlmProvider } from '../types';
import { round } from '../util';
import { segmentText } from '../text/segment';
import { embedInput, runStructured, type StructuredResult } from './structured';

export interface HighlightPromptInput {
  segments: readonly CaptionSegment[];
  durationSec: number;
  /** Number of clips wanted. */
  count: number;
  targetDurationSec: number;
  minDurationSec?: number;
  maxDurationSec?: number;
}

export const highlightClipSchema = z.object({
  start: z.number().min(0),
  end: z.number().positive(),
  title: z.string().trim().min(1).max(100),
  hook: z.string().trim().max(200).default(''),
  score: z.number().min(0).max(100),
  reason: z.string().max(400).default(''),
});
export const highlightsSchema = z.object({ clips: z.array(highlightClipSchema).max(30) });
export type HighlightClip = z.output<typeof highlightClipSchema>;

const SYSTEM = `You are an editor who cuts long Persian videos (webinars, podcasts, interviews) into viral short clips for Instagram reels.
You receive a timestamped transcript. Choose the best self-contained moments: a strong opening line, one complete idea, a clear payoff, emotional or surprising or highly useful content. Avoid clips that start or end mid-sentence.
Reply with ONE JSON object only: {"clips": [{"start": seconds, "end": seconds, "title": string, "hook": string, "score": 0-100, "reason": string}]}
- start/end must be transcript line boundaries; clips must not overlap.
- title is a catchy Persian title (≤ 8 words); hook is the Persian on-screen hook for the first seconds.
- score = predicted engagement (100 = best). Order by score descending.`;

function transcriptLines(segments: readonly CaptionSegment[]): string {
  return segments.map((s) => `[${s.start.toFixed(2)}-${s.end.toFixed(2)}] ${segmentText(s)}`).join('\n');
}

/** Parse `[start-end] text` transcript lines back into segments (mock LLM, debugging). */
export function parseTranscriptLines(text: string): CaptionSegment[] {
  const out: CaptionSegment[] = [];
  for (const m of text.matchAll(/^\[(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\] (.*)$/gm)) {
    const start = Number(m[1]);
    const end = Number(m[2]);
    const words = m[3]!.split(/\s+/).filter(Boolean);
    const step = words.length ? (end - start) / words.length : 0;
    out.push({ id: `t-${out.length + 1}`, start, end, words: words.map((w, i) => ({ text: w, start: round(start + i * step), end: round(start + (i + 1) * step) })) });
  }
  return out;
}

export function buildHighlightsPrompt(input: HighlightPromptInput): { system: string; user: string } {
  const min = input.minDurationSec ?? Math.max(5, input.targetDurationSec * 0.5);
  const max = input.maxDurationSec ?? input.targetDurationSec * 1.5;
  const user = `Pick ${input.count} clips of about ${input.targetDurationSec} s each (between ${round(min, 1)} and ${round(max, 1)} s). Video length: ${round(input.durationSec, 1)} s.
Transcript:
${transcriptLines(input.segments)}
${embedInput({ count: input.count, targetDurationSec: input.targetDurationSec, minDurationSec: min, maxDurationSec: max, durationSec: input.durationSec })}`;
  return { system: SYSTEM, user };
}

/**
 * Snap clips to transcript segment boundaries, enforce min/max duration, drop overlaps (higher
 * score wins), rank by score and fill up with heuristic picks when the model returned too few.
 */
export function sanitizeHighlights(clips: readonly HighlightClip[], input: HighlightPromptInput): HighlightClip[] {
  const segs = [...input.segments].sort((a, b) => a.start - b.start);
  if (!segs.length) return [];
  const min = input.minDurationSec ?? Math.max(5, input.targetDurationSec * 0.5);
  const max = input.maxDurationSec ?? input.targetDurationSec * 1.5;
  const snapped: HighlightClip[] = [];
  for (const c of clips) {
    const snappedClip = snapClip(c.start, c.end, segs, min, max);
    if (snappedClip) snapped.push({ ...c, ...snappedClip });
  }
  const ranked = [...snapped].sort((a, b) => b.score - a.score);
  const chosen: HighlightClip[] = [];
  for (const c of ranked) {
    if (chosen.length >= input.count) break;
    if (chosen.some((o) => c.start < o.end && o.start < c.end)) continue;
    chosen.push({ ...c, start: round(c.start), end: round(c.end), score: round(c.score, 1) });
  }
  if (chosen.length < input.count) {
    for (const h of heuristicHighlights({ ...input, count: input.count * 3 })) {
      if (chosen.length >= input.count) break;
      if (chosen.some((o) => h.start < o.end && o.start < h.end)) continue;
      chosen.push(h);
    }
  }
  return chosen.sort((a, b) => b.score - a.score);
}

function snapClip(start: number, end: number, segs: readonly CaptionSegment[], min: number, max: number): { start: number; end: number } | null {
  if (!(end > start)) return null;
  // start: the segment containing `start` (or the next one); end: the segment containing `end`
  let si = segs.findIndex((s) => s.end > start);
  if (si < 0) return null;
  let ei = segs.length - 1;
  for (let i = si; i < segs.length; i++) {
    if (segs[i]!.start >= end) {
      ei = Math.max(si, i - 1);
      break;
    }
  }
  // grow to min duration, shrink to max duration
  while (segs[ei]!.end - segs[si]!.start < min && ei < segs.length - 1) ei++;
  while (segs[ei]!.end - segs[si]!.start < min && si > 0) si--;
  while (segs[ei]!.end - segs[si]!.start > max && ei > si) ei--;
  const s = segs[si]!.start;
  const e = segs[ei]!.end;
  if (e - s > max * 1.2 || e - s < Math.min(min, 1)) return null;
  return { start: s, end: e };
}

const HOOK_WORDS = ['چرا', 'چطور', 'راز', 'مهم', 'اشتباه', 'بهترین', 'هیچ‌وقت', 'همیشه', 'نکته', 'باور', 'عجیب', 'رایگان', 'سریع', 'ساده', 'پول', 'موفقیت'];

/**
 * Deterministic highlight picker (used when the LLM is unavailable/insufficient and by the mock):
 * sliding windows over segments scored by speech density, questions/exclamations, numbers and
 * hook words; greedy non-overlapping selection.
 */
export function heuristicHighlights(input: HighlightPromptInput): HighlightClip[] {
  const segs = [...input.segments].sort((a, b) => a.start - b.start);
  if (!segs.length) return [];
  const min = input.minDurationSec ?? Math.max(5, input.targetDurationSec * 0.5);
  const max = input.maxDurationSec ?? input.targetDurationSec * 1.5;
  const windows: HighlightClip[] = [];
  for (let i = 0; i < segs.length; i++) {
    let j = i;
    while (j < segs.length - 1 && segs[j]!.end - segs[i]!.start < input.targetDurationSec) j++;
    const start = segs[i]!.start;
    const end = segs[j]!.end;
    const dur = end - start;
    if (dur < Math.min(min, input.durationSec) * 0.8 || dur > max) continue;
    const texts = segs.slice(i, j + 1).map(segmentText);
    const text = texts.join(' ');
    const words = text.split(/\s+/).filter(Boolean).length;
    const density = words / Math.max(1, dur);
    let score = Math.min(40, density * 14);
    score += (text.match(/[؟?]/g)?.length ?? 0) * 6;
    score += (text.match(/!/g)?.length ?? 0) * 4;
    score += (text.match(/[0-9۰-۹]+/g)?.length ?? 0) * 3;
    score += HOOK_WORDS.filter((w) => text.includes(w)).length * 7;
    if (/[.!؟?]$/.test(texts.at(-1) ?? '')) score += 8;
    const firstWords = texts[0]!.split(/\s+/).slice(0, 7).join(' ');
    windows.push({
      start: round(start),
      end: round(end),
      title: firstWords.slice(0, 60) || 'لحظهٔ برتر',
      hook: firstWords,
      score: round(Math.min(100, score), 1),
      reason: 'heuristic: speech density, questions, numbers and hook words',
    });
  }
  windows.sort((a, b) => b.score - a.score || a.start - b.start);
  const chosen: HighlightClip[] = [];
  for (const w of windows) {
    if (chosen.length >= input.count) break;
    if (chosen.some((o) => w.start < o.end && o.start < w.end)) continue;
    chosen.push(w);
  }
  return chosen;
}

export async function selectHighlights(
  llm: LlmProvider,
  input: HighlightPromptInput,
  signal?: AbortSignal,
): Promise<StructuredResult<{ clips: HighlightClip[] }> & { highlights: HighlightClip[] }> {
  const { system, user } = buildHighlightsPrompt(input);
  const res = await runStructured(llm, { task: 'highlights', system, user, schema: highlightsSchema, maxTokens: 3000 }, signal);
  return { ...res, highlights: sanitizeHighlights(res.data.clips, input) };
}
