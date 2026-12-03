import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, or, schema, sql, type DbOrTx } from '@tadvingari/db';
import { extractCaptionCorrections, type CaptionCorrection, type Language, type ProjectDoc } from '@tadvingari/shared';

/*
 * Opt-in caption corrections for improving Persian speech-to-text (roadmap risk «کیفیت پایین زیرنویس
 * فارسی»; privacy policy §3.4 «اهدای داده برای بهبود زیرنویس فارسی»).
 *
 * - Consent is per user (`users.caption_data_consent_at`), off by default, revocable at any time.
 * - Only personal projects contribute: a team's media belongs to the team, not to the member.
 * - On every save of a personal project by a consenting owner, each transcript of the project is
 *   compared with the captions (`extractCaptionCorrections`) and the changed segments are kept on
 *   the transcript row (media time, so audio slice + corrected text form a training sample).
 * - Revoking consent deletes the stored corrections of all the user's transcripts at once; the
 *   export only returns rows whose user still consents.
 */

type ProjectRow = typeof schema.projects.$inferSelect;

export interface CaptionDataConsent {
  captionCorrections: boolean;
  grantedAt: string | null;
}

export async function getCaptionDataConsent(db: DbOrTx, userId: string): Promise<CaptionDataConsent> {
  const [u] = await db.select({ at: schema.users.captionDataConsentAt }).from(schema.users).where(eq(schema.users.id, userId));
  return { captionCorrections: Boolean(u?.at), grantedAt: u?.at?.toISOString() ?? null };
}

/** Grant or revoke. Revoking erases every stored correction of the user's transcripts. */
export async function setCaptionDataConsent(db: DbOrTx, userId: string, granted: boolean, now: Date): Promise<CaptionDataConsent & { erasedTranscripts: number }> {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select({ at: schema.users.captionDataConsentAt }).from(schema.users).where(eq(schema.users.id, userId)).for('update');
    let erased = 0;
    if (granted) {
      if (!cur?.at) await tx.update(schema.users).set({ captionDataConsentAt: now }).where(eq(schema.users.id, userId));
    } else {
      await tx.update(schema.users).set({ captionDataConsentAt: null }).where(eq(schema.users.id, userId));
      const personalProjects = tx
        .select({ id: schema.projects.id })
        .from(schema.projects)
        .where(and(eq(schema.projects.userId, userId), isNull(schema.projects.teamId)));
      const rows = await tx
        .update(schema.transcripts)
        .set({ corrections: null, correctedWords: 0, correctedAt: null, correctionConsent: false })
        .where(
          and(
            or(eq(schema.transcripts.userId, userId), inArray(schema.transcripts.projectId, personalProjects)),
            or(eq(schema.transcripts.correctionConsent, true), isNotNull(schema.transcripts.corrections)),
          ),
        )
        .returning({ id: schema.transcripts.id });
      erased = rows.length;
    }
    const at = granted ? (cur?.at ?? now) : null;
    return { captionCorrections: granted, grantedAt: at?.toISOString() ?? null, erasedTranscripts: erased };
  });
}

export interface RecordResult {
  /** Transcripts whose stored corrections changed. */
  updated: number;
  /** Corrected segments now stored across the project's transcripts. */
  segments: number;
}

/**
 * Compare the project's transcripts with the saved document and keep the corrections. No-op for
 * team projects, users without consent and documents without captions. Cheap enough for autosave:
 * one indexed lookup when there is nothing to do.
 */
export async function recordCaptionCorrections(db: DbOrTx, input: { userId: string; project: Pick<ProjectRow, 'id' | 'userId' | 'teamId'>; doc: ProjectDoc; now: Date }): Promise<RecordResult> {
  const none: RecordResult = { updated: 0, segments: 0 };
  const { project, doc } = input;
  if (project.teamId || project.userId !== input.userId) return none;
  if (!doc.captions?.segments.length) return none;
  const consent = await getCaptionDataConsent(db, input.userId);
  if (!consent.captionCorrections) return none;

  const transcripts = await db
    .select({
      id: schema.transcripts.id,
      assetId: schema.transcripts.assetId,
      language: schema.transcripts.language,
      segments: schema.transcripts.segments,
      corrections: schema.transcripts.corrections,
      createdAt: schema.transcripts.createdAt,
    })
    .from(schema.transcripts)
    .where(eq(schema.transcripts.projectId, project.id))
    .orderBy(desc(schema.transcripts.createdAt));
  // The newest transcript per asset + language is what the captions came from.
  const seen = new Set<string>();
  let updated = 0;
  let segments = 0;
  for (const t of transcripts) {
    const key = `${t.assetId}:${t.language}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const report = extractCaptionCorrections(doc, t.assetId, t.segments);
    const next: CaptionCorrection[] | null = report.corrections.length ? report.corrections : null;
    segments += report.corrections.length;
    if (JSON.stringify(next) === JSON.stringify(t.corrections ?? null)) continue;
    await db
      .update(schema.transcripts)
      .set({ corrections: next, correctedWords: report.editedWords, correctedAt: next ? input.now : null, correctionConsent: next !== null, updatedAt: input.now })
      .where(eq(schema.transcripts.id, t.id));
    updated += 1;
  }
  return { updated, segments };
}

export interface CorrectionSample {
  transcriptId: string;
  assetId: string;
  /** Object key of the source media (the training pipeline extracts the audio slices). */
  storageKey: string | null;
  language: string;
  provider: string;
  durationSec: number | null;
  correctedAt: string;
  correctedWords: number;
  wordCount: number;
  corrections: CaptionCorrection[];
}

export interface CorrectionPage {
  items: CorrectionSample[];
  nextCursor: string | null;
}

/**
 * Consented corrections for the training pipeline, oldest first (keyset on corrected_at, id).
 * Only users who still consent; deleted media is skipped.
 */
export async function listCorrectionSamples(db: DbOrTx, opts: { limit: number; cursor?: string | null; language?: Language | null }): Promise<CorrectionPage> {
  let after: { at: Date; id: string } | null = null;
  if (opts.cursor) {
    const [at, id] = Buffer.from(opts.cursor, 'base64url').toString('utf8').split('|');
    const d = new Date(at ?? '');
    if (!Number.isNaN(d.getTime()) && id) after = { at: d, id };
  }
  const t = schema.transcripts;
  const rows = await db
    .select({
      id: t.id,
      assetId: t.assetId,
      language: t.language,
      provider: t.provider,
      durationSec: t.durationSec,
      correctedAt: t.correctedAt,
      correctedWords: t.correctedWords,
      wordCount: t.wordCount,
      corrections: t.corrections,
      storageKey: schema.assets.storageKey,
    })
    .from(t)
    .innerJoin(schema.users, eq(schema.users.id, t.userId))
    .innerJoin(schema.assets, eq(schema.assets.id, t.assetId))
    .where(
      and(
        eq(t.correctionConsent, true),
        isNotNull(t.correctedAt),
        isNotNull(t.corrections),
        isNotNull(schema.users.captionDataConsentAt),
        isNull(schema.assets.deletedAt),
        opts.language ? eq(t.language, opts.language) : undefined,
        after ? or(gt(t.correctedAt, after.at), and(eq(t.correctedAt, after.at), gt(t.id, after.id))) : undefined,
      ),
    )
    .orderBy(asc(t.correctedAt), asc(t.id))
    .limit(opts.limit + 1);
  const page = rows.slice(0, opts.limit);
  const last = page.at(-1);
  return {
    items: page.map((r) => ({
      transcriptId: r.id,
      assetId: r.assetId,
      storageKey: r.storageKey,
      language: r.language,
      provider: r.provider,
      durationSec: r.durationSec,
      correctedAt: r.correctedAt!.toISOString(),
      correctedWords: r.correctedWords,
      wordCount: r.wordCount,
      corrections: r.corrections ?? [],
    })),
    nextCursor: rows.length > opts.limit && last ? Buffer.from(`${last.correctedAt!.toISOString()}|${last.id}`, 'utf8').toString('base64url') : null,
  };
}

export interface CorrectionSummary {
  consentingUsers: number;
  transcripts: number;
  segments: number;
  correctedWords: number;
  /** Words of the corrected transcripts (denominator for a rough word error rate). */
  words: number;
  /** correctedWords / words in percent, a lower bound of the engine's WER on these files. */
  observedWerPct: number | null;
  byProvider: { provider: string; transcripts: number; correctedWords: number; words: number }[];
}

export async function correctionSummary(db: DbOrTx): Promise<CorrectionSummary> {
  const t = schema.transcripts;
  const [users] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.users).where(isNotNull(schema.users.captionDataConsentAt));
  const byProvider = await db
    .select({
      provider: t.provider,
      transcripts: sql<number>`count(*)::int`,
      segments: sql<number>`coalesce(sum(jsonb_array_length(${t.corrections})), 0)::int`,
      correctedWords: sql<number>`coalesce(sum(${t.correctedWords}), 0)::int`,
      words: sql<number>`coalesce(sum(${t.wordCount}), 0)::int`,
    })
    .from(t)
    .innerJoin(schema.users, eq(schema.users.id, t.userId))
    .where(and(eq(t.correctionConsent, true), isNotNull(t.corrections), isNotNull(schema.users.captionDataConsentAt)))
    .groupBy(t.provider)
    .orderBy(t.provider);
  const sum = (k: 'transcripts' | 'segments' | 'correctedWords' | 'words') => byProvider.reduce((s, r) => s + Number(r[k]), 0);
  const words = sum('words');
  const correctedWords = sum('correctedWords');
  return {
    consentingUsers: users?.n ?? 0,
    transcripts: sum('transcripts'),
    segments: sum('segments'),
    correctedWords,
    words,
    observedWerPct: words > 0 ? Math.round((10_000 * correctedWords) / words) / 100 : null,
    byProvider: byProvider.map((r) => ({ provider: r.provider, transcripts: Number(r.transcripts), correctedWords: Number(r.correctedWords), words: Number(r.words) })),
  };
}
