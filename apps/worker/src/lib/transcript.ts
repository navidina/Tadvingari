import path from 'node:path';
import { correctTranscriptSpelling, groupWordsIntoSegments, normalizeTranscriptWords, segmentsToWords, wordsToText, type SegmentOptions } from '@tadvingari/ai';
import { and, desc, eq, schema, type DbOrTx } from '@tadvingari/db';
import { extractAudio, probe } from '@tadvingari/renderer';
import { AppError, type CaptionSegment, type Language, type Word } from '@tadvingari/shared';
import type { ProcessorContext } from '../types';
import { sumUsd } from './billing';
import type { AssetRow } from './assets';

export type TranscriptRow = typeof schema.transcripts.$inferSelect;

export interface TranscriptionResult {
  language: Language;
  durationSec: number;
  words: Word[];
  segments: CaptionSegment[];
  text: string;
  provider: string;
  costUsd: number;
  /** Indexes of words changed by the LLM spelling pass. */
  corrected: number;
}

export interface TranscribeOptions {
  language: Language;
  segment?: SegmentOptions;
  /** Run the LLM spelling pass (Persian only; best effort — failures keep the raw words). */
  spellFix?: boolean;
  /** Progress range [from, to] reported while transcribing. */
  progress?: [number, number];
  /**
   * Called with the measured length of the audio before the paid STT call (e.g. to check the
   * token hold covers it: assertReservationCovers).
   */
  beforeSpend?: (seconds: number) => Promise<void>;
}

/**
 * Media file → normalized, segmented transcript: extracts 16 kHz mono wav, runs STT through the
 * router, normalizes Persian text (ی/ک, ZWNJ, punctuation), optionally fixes spelling with the LLM
 * (word timings preserved) and groups words into caption segments.
 */
export async function transcribeFile(ctx: ProcessorContext, mediaFile: string, opts: TranscribeOptions): Promise<TranscriptionResult> {
  const [p0, p1] = opts.progress ?? [5, 90];
  const at = (f: number) => p0 + (p1 - p0) * f;
  const info = await probe(mediaFile, { signal: ctx.signal }).catch((err: unknown) => {
    if (ctx.signal.aborted) throw err;
    throw new AppError('MEDIA_UNREADABLE', { cause: err });
  });
  if (!info.hasAudio) throw new AppError('UNSUPPORTED_MEDIA', { messageFa: 'این فایل صدا ندارد؛ برای زیرنویس خودکار فایلی با صدای گفتار لازم است.' });
  await ctx.progress(at(0.05), 'در حال آماده‌سازی صدا');
  const wav = path.join(await ctx.workDir(), `stt-${Date.now().toString(36)}.wav`);
  await extractAudio(mediaFile, wav, { format: 'wav', sampleRate: 16000, mono: true, signal: ctx.signal });
  // The decoded audio is the real length; the container header (info.durationSec) can be forged.
  const measured = await probe(wav, { signal: ctx.signal }).then((w) => w.durationSec).catch(() => 0);
  const realSec = Math.max(info.durationSec, measured);
  await opts.beforeSpend?.(realSec);
  await ctx.progress(at(0.2), 'در حال تبدیل گفتار به متن');
  const stt = await ctx.runtime.ai.stt.transcribe({ filePath: wav, language: opts.language, durationSec: realSec }, ctx.signal);
  let words = segmentsToWords(stt.segments);
  if (opts.language !== 'en') words = normalizeTranscriptWords(words);
  let costUsd = stt.costUsd;
  let corrected = 0;
  if (opts.spellFix && opts.language === 'fa' && words.length > 0) {
    await ctx.progress(at(0.75), 'در حال اصلاح املایی متن');
    try {
      const fixed = await correctTranscriptSpelling(ctx.runtime.ai.llm, words, { signal: ctx.signal });
      words = fixed.words;
      corrected = fixed.changed.length;
      costUsd = sumUsd(costUsd, fixed.costUsd);
    } catch (err) {
      if (ctx.signal.aborted) throw err;
      ctx.log.warn({ err }, 'spelling correction failed; keeping raw transcript');
    }
  }
  const segments = groupWordsIntoSegments(words, opts.segment);
  await ctx.progress(at(1), 'متن آماده شد');
  return {
    language: opts.language,
    durationSec: Math.max(stt.durationSec || 0, realSec),
    words,
    segments,
    text: wordsToText(words),
    provider: stt.provider,
    costUsd: sumUsd(costUsd),
    corrected,
  };
}

export async function saveTranscript(
  db: DbOrTx,
  input: { asset: Pick<AssetRow, 'id'>; projectId: string | null; jobId: string; userId: string | null; result: Pick<TranscriptionResult, 'language' | 'segments' | 'durationSec' | 'provider'> },
): Promise<TranscriptRow> {
  const words = segmentsToWords(input.result.segments);
  const conf = words.filter((w) => typeof w.confidence === 'number');
  const avg = conf.length ? conf.reduce((s, w) => s + (w.confidence ?? 0), 0) / conf.length : null;
  const [row] = await db
    .insert(schema.transcripts)
    .values({
      assetId: input.asset.id,
      projectId: input.projectId,
      jobId: input.jobId,
      userId: input.userId,
      language: input.result.language,
      provider: input.result.provider,
      segments: input.result.segments,
      text: wordsToText(words),
      durationSec: input.result.durationSec,
      wordCount: words.length,
      avgConfidence: avg === null ? null : Math.round(avg * 1000) / 1000,
    })
    .returning();
  return row!;
}

/** Newest transcript of an asset in a language (reused by silence cut / shorts / dub). */
export async function latestTranscript(db: DbOrTx, assetId: string, language?: Language): Promise<TranscriptRow | null> {
  const [row] = await db
    .select()
    .from(schema.transcripts)
    .where(language ? and(eq(schema.transcripts.assetId, assetId), eq(schema.transcripts.language, language)) : eq(schema.transcripts.assetId, assetId))
    .orderBy(desc(schema.transcripts.createdAt))
    .limit(1);
  return row ?? null;
}

export interface EnsuredTranscript {
  transcriptId: string;
  segments: CaptionSegment[];
  durationSec: number;
  /** STT/LLM spend of this call (0 when an existing transcript was reused). */
  costUsd: number;
  provider: string | null;
  reused: boolean;
}

/**
 * The asset's newest transcript in `language`, or a fresh one (transcribed from `file()` and
 * saved). Long-to-shorts and dubbing reuse what the user already paid for and corrected.
 */
export async function ensureTranscript(
  ctx: ProcessorContext,
  asset: Pick<AssetRow, 'id' | 'durationSec'>,
  file: () => Promise<string>,
  opts: { language: Language; projectId: string | null; userId: string | null; progress?: [number, number]; beforeSpend?: (seconds: number) => Promise<void> },
): Promise<EnsuredTranscript> {
  const existing = await latestTranscript(ctx.runtime.db, asset.id, opts.language);
  if (existing && existing.segments.length) {
    return {
      transcriptId: existing.id,
      segments: existing.segments,
      durationSec: existing.durationSec ?? asset.durationSec ?? 0,
      costUsd: 0,
      provider: null,
      reused: true,
    };
  }
  const result = await transcribeFile(ctx, await file(), {
    language: opts.language,
    spellFix: true,
    ...(opts.progress ? { progress: opts.progress } : {}),
    ...(opts.beforeSpend ? { beforeSpend: opts.beforeSpend } : {}),
  });
  const row = await saveTranscript(ctx.runtime.db, { asset, projectId: opts.projectId, jobId: ctx.jobId, userId: opts.userId, result });
  return { transcriptId: row.id, segments: result.segments, durationSec: result.durationSec, costUsd: result.costUsd, provider: result.provider, reused: false };
}
