import type { FastifyInstance } from 'fastify';
import { totalCutDuration } from '@tadvingari/composer';
import { and, desc, eq, ilike, inArray, isNull, lt, ne, schema, sql, type DbOrTx } from '@tadvingari/db';
import {
  AppError,
  collectAssetIds,
  computeContentDuration,
  emptyProjectDoc,
  formatJalali,
  toPersianDigits,
  isUuid,
  type Aspect,
  type ProjectDoc,
  type ProjectDto,
  type ProjectVersionDto,
} from '@tadvingari/shared';
import { getTemplate, templateAssetParams } from '@tadvingari/templates';
import type { OwnerContext } from '../../lib/context';
import { signedUrl } from './assets';
import { assertResourceAccess, assertUuid, beforeCursor, contextPlan, decodeCursor, encodeCursor, page, type OwnedResource } from './common';

export type ProjectRow = typeof schema.projects.$inferSelect;
export type VersionRow = typeof schema.projectVersions.$inferSelect;

const NOT_FOUND_FA = 'پروژهٔ موردنظر پیدا نشد.';

/** Autosaves by the same user within this window replace each other (one history entry per window). */
export const AUTOSAVE_COALESCE_MS = 2 * 60 * 1000;
/** Hard cap of autosave entries kept per project (named versions are never pruned by count). */
export const MAX_AUTOSAVES_PER_PROJECT = 200;

// ---------------------------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------------------------

export function versionToDto(v: VersionRow): ProjectVersionDto {
  return { id: v.id, projectId: v.projectId, label: v.label, autosave: v.autosave, createdBy: v.createdById, createdAt: v.createdAt.toISOString() };
}

/** DTOs for many projects (thumbnail URLs resolved in one query). */
export async function projectsToDtos(app: FastifyInstance, rows: ProjectRow[]): Promise<ProjectDto[]> {
  const thumbIds = [...new Set(rows.map((r) => r.thumbnailAssetId).filter((x): x is string => Boolean(x)))];
  const thumbs = new Map<string, string | null>();
  if (thumbIds.length) {
    const assets = await app.db
      .select({ id: schema.assets.id, kind: schema.assets.kind, storageKey: schema.assets.storageKey, thumbnailKey: schema.assets.thumbnailKey })
      .from(schema.assets)
      .where(and(inArray(schema.assets.id, thumbIds), isNull(schema.assets.deletedAt), eq(schema.assets.status, 'ready')));
    for (const a of assets) {
      const key = a.thumbnailKey ?? (a.kind === 'image' || a.kind === 'logo' ? a.storageKey : null);
      thumbs.set(a.id, await signedUrl(app, key));
    }
  }
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    aspect: r.aspect,
    ownerType: r.ownerType,
    teamId: r.teamId,
    currentVersionId: r.currentVersionId,
    thumbnailUrl: r.thumbnailAssetId ? (thumbs.get(r.thumbnailAssetId) ?? null) : null,
    durationSec: r.durationSec,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
}

export async function projectToDto(app: FastifyInstance, row: ProjectRow): Promise<ProjectDto> {
  return (await projectsToDtos(app, [row]))[0]!;
}

function owned(row: ProjectRow): OwnedResource {
  return { ownerType: row.ownerType, userId: row.userId, teamId: row.teamId };
}

// ---------------------------------------------------------------------------------------------
// Loading + access
// ---------------------------------------------------------------------------------------------

export async function loadProject(app: FastifyInstance, userId: string, id: string, permission: 'projects.view' | 'projects.edit' = 'projects.view'): Promise<ProjectRow> {
  assertUuid(id, NOT_FOUND_FA);
  const [row] = await app.db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, id), isNull(schema.projects.deletedAt)))
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', { messageFa: NOT_FOUND_FA });
  await assertResourceAccess(app.db, userId, owned(row), permission, NOT_FOUND_FA);
  return row;
}

export async function loadVersion(db: DbOrTx, projectId: string, versionId: string): Promise<VersionRow> {
  if (!isUuid(versionId)) throw new AppError('NOT_FOUND', { messageFa: 'نسخهٔ موردنظر پیدا نشد.' });
  const [row] = await db
    .select()
    .from(schema.projectVersions)
    .where(and(eq(schema.projectVersions.id, versionId), eq(schema.projectVersions.projectId, projectId)))
    .limit(1);
  if (!row) throw new AppError('NOT_FOUND', { messageFa: 'نسخهٔ موردنظر پیدا نشد.' });
  return row;
}

/** Current version (null for a project that has none yet) and its document. */
export async function currentState(db: DbOrTx, project: ProjectRow): Promise<{ version: VersionRow | null; doc: ProjectDoc }> {
  if (!project.currentVersionId) return { version: null, doc: emptyProjectDoc(project.aspect) };
  const version = await loadVersion(db, project.id, project.currentVersionId);
  return { version, doc: version.doc };
}

// ---------------------------------------------------------------------------------------------
// Document checks
// ---------------------------------------------------------------------------------------------

/** Asset ids held by `image` params of the motion templates used in a document. */
export function motionAssetIds(doc: ProjectDoc): string[] {
  const out = new Set<string>();
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      if (clip.kind !== 'motion') continue;
      const def = getTemplate(clip.templateId);
      if (!def) continue;
      for (const key of templateAssetParams(def)) {
        const v = clip.params[key];
        if (typeof v === 'string' && v !== '') out.add(v);
      }
    }
  }
  return [...out];
}

/**
 * Every asset a document references (media clips, custom fonts, template image params) must be
 * live and belong to the project's owner (its own assets, its team's, or system assets). Prevents a
 * document from pointing the render worker at someone else's files.
 */
export async function assertDocAssets(db: DbOrTx, doc: ProjectDoc, owner: { userId: string; teamId: string | null }): Promise<void> {
  const ids = [...new Set([...collectAssetIds(doc), ...motionAssetIds(doc)])];
  if (!ids.length) return;
  const uuids = ids.filter(isUuid);
  const rows = uuids.length
    ? await db
        .select({ id: schema.assets.id, ownerType: schema.assets.ownerType, userId: schema.assets.userId, teamId: schema.assets.teamId, status: schema.assets.status })
        .from(schema.assets)
        .where(and(inArray(schema.assets.id, uuids), isNull(schema.assets.deletedAt)))
    : [];
  const ok = new Set(
    rows
      .filter((a) => a.status === 'ready')
      .filter((a) => a.ownerType === 'system' || (owner.teamId ? a.teamId === owner.teamId : a.userId === owner.userId && !a.teamId))
      .map((a) => a.id),
  );
  const missing = ids.filter((id) => !ok.has(id));
  if (missing.length) {
    throw new AppError('VALIDATION_ERROR', {
      messageFa: 'بعضی از فایل‌های استفاده‌شده در پروژه پیدا نشدند یا متعلق به شما نیستند.',
      details: { issues: missing.map((id) => ({ path: 'doc.tracks', message: `asset ${id} not found`, code: 'invalid_asset' })), assetIds: missing },
    });
  }
}

/** A brand kit set on a document must belong to the project's workspace. */
export async function assertDocBrandKit(db: DbOrTx, doc: ProjectDoc, owner: { userId: string; teamId: string | null }): Promise<void> {
  const id = doc.brandKitId;
  if (!id) return;
  const [kit] = isUuid(id)
    ? await db.select({ id: schema.brandKits.id, userId: schema.brandKits.userId, teamId: schema.brandKits.teamId, ownerType: schema.brandKits.ownerType }).from(schema.brandKits).where(eq(schema.brandKits.id, id))
    : [];
  const ok = kit && (owner.teamId ? kit.teamId === owner.teamId : kit.ownerType === 'user' && kit.userId === owner.userId);
  if (!ok) {
    throw new AppError('VALIDATION_ERROR', {
      messageFa: 'کیت برند انتخاب‌شده در این فضای کاری پیدا نشد.',
      details: { issues: [{ path: 'doc.brandKitId', message: 'brand kit not found', code: 'invalid_reference' }] },
    });
  }
}

/** Reference checks for a document about to be saved on `project`. */
export async function assertDocForProject(db: DbOrTx, project: Pick<ProjectRow, 'userId' | 'teamId'>, doc: ProjectDoc): Promise<void> {
  const owner = { userId: project.userId, teamId: project.teamId };
  await assertDocAssets(db, doc, owner);
  await assertDocBrandKit(db, doc, owner);
}

/**
 * Output length of a document: the duration that covers every clip minus the removed ranges
 * (`doc.cuts`, e.g. silence cut). Export quotes, HD token reservations, the render-quota check and
 * `projects.duration_sec` use it, so they match what the worker renders and charges.
 */
export function effectiveDuration(doc: ProjectDoc): number {
  const total = Math.max(doc.duration, computeContentDuration(doc));
  return Math.max(0, total - totalCutDuration(doc.cuts, total));
}

// ---------------------------------------------------------------------------------------------
// Create / list
// ---------------------------------------------------------------------------------------------

export interface CreateProjectInput {
  title: string;
  doc: ProjectDoc;
  label?: string | null;
  thumbnailAssetId?: string | null;
}

export async function createProject(app: FastifyInstance, ctx: { userId: string; teamId: string | null }, input: CreateProjectInput): Promise<{ project: ProjectRow; version: VersionRow }> {
  const now = app.now();
  return app.db.transaction(async (tx) => {
    const [project] = await tx
      .insert(schema.projects)
      .values({
        ownerType: ctx.teamId ? 'team' : 'user',
        userId: ctx.userId,
        teamId: ctx.teamId,
        title: input.title,
        aspect: input.doc.aspect,
        durationSec: effectiveDuration(input.doc),
        thumbnailAssetId: input.thumbnailAssetId ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const [version] = await tx
      .insert(schema.projectVersions)
      .values({ projectId: project!.id, doc: input.doc, label: input.label ?? 'نسخهٔ اولیه', autosave: false, createdById: ctx.userId, createdAt: now })
      .returning();
    const [updated] = await tx.update(schema.projects).set({ currentVersionId: version!.id, updatedAt: now }).where(eq(schema.projects.id, project!.id)).returning();
    return { project: updated!, version: version! };
  });
}

export async function listProjects(
  app: FastifyInstance,
  ctx: OwnerContext,
  q: { q?: string; cursor?: string; limit: number },
): Promise<{ items: ProjectRow[]; nextCursor: string | null }> {
  const cursor = decodeCursor(q.cursor);
  const search = q.q?.trim();
  const rows = await app.db
    .select()
    .from(schema.projects)
    .where(
      and(
        ctx.teamId ? eq(schema.projects.teamId, ctx.teamId) : and(eq(schema.projects.userId, ctx.userId), eq(schema.projects.ownerType, 'user')),
        isNull(schema.projects.deletedAt),
        search ? ilike(schema.projects.title, `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`) : undefined,
        beforeCursor(cursor, schema.projects.updatedAt, schema.projects.id),
      ),
    )
    .orderBy(desc(schema.projects.updatedAt), desc(schema.projects.id))
    .limit(q.limit + 1);
  return page(rows, q.limit, (r) => encodeCursor(r, 'updatedAt'));
}

// ---------------------------------------------------------------------------------------------
// Saving versions (autosave with coalescing + optimistic concurrency)
// ---------------------------------------------------------------------------------------------

export interface SaveVersionInput {
  doc: ProjectDoc;
  /** `undefined` = no concurrency check; `null` = "I edited a project without versions". */
  baseVersionId?: string | null;
  label?: string | null;
  autosave: boolean;
}

export interface SaveVersionResult {
  project: ProjectRow;
  version: VersionRow;
  /** True when an autosave replaced the previous autosave of the same 2-minute window. */
  coalesced: boolean;
}

export function versionConflict(currentVersionId: string | null): AppError {
  return new AppError('VERSION_CONFLICT', { details: { currentVersionId } });
}

/**
 * Save a new version as the project's current one. With `baseVersionId` the save only succeeds if
 * nobody saved since (409 VERSION_CONFLICT with the current id otherwise). Autosaves by the same
 * user within AUTOSAVE_COALESCE_MS replace the previous autosave (the new row keeps the window's
 * start time), so history holds at most one autosave per window; named versions are never replaced.
 */
export async function saveVersion(app: FastifyInstance, userId: string, projectId: string, input: SaveVersionInput): Promise<SaveVersionResult> {
  const now = app.now();
  const result = await app.db.transaction(async (tx) => {
    const [project] = await tx.select().from(schema.projects).where(eq(schema.projects.id, projectId)).for('update');
    if (!project || project.deletedAt) throw new AppError('NOT_FOUND', { messageFa: NOT_FOUND_FA });
    if (input.baseVersionId !== undefined && input.baseVersionId !== project.currentVersionId) throw versionConflict(project.currentVersionId);

    let previous: VersionRow | null = null;
    if (project.currentVersionId) {
      const [row] = await tx.select().from(schema.projectVersions).where(eq(schema.projectVersions.id, project.currentVersionId));
      previous = row ?? null;
    }
    const coalesce =
      input.autosave &&
      !input.label &&
      previous !== null &&
      previous.autosave &&
      !previous.label &&
      previous.createdById === userId &&
      now.getTime() - previous.createdAt.getTime() < AUTOSAVE_COALESCE_MS;

    const [version] = await tx
      .insert(schema.projectVersions)
      .values({
        projectId,
        doc: input.doc,
        label: input.label ?? null,
        autosave: input.autosave && !input.label,
        createdById: userId,
        createdAt: coalesce ? previous!.createdAt : now,
      })
      .returning();
    const [updated] = await tx
      .update(schema.projects)
      .set({ currentVersionId: version!.id, aspect: input.doc.aspect, durationSec: effectiveDuration(input.doc), updatedAt: now })
      .where(eq(schema.projects.id, projectId))
      .returning();
    if (coalesce) await tx.delete(schema.projectVersions).where(eq(schema.projectVersions.id, previous!.id));
    return { project: updated!, version: version!, coalesced: coalesce };
  });
  await pruneAutosaves(app, result.project).catch((err: unknown) => app.log.warn({ err, projectId }, 'autosave pruning failed'));
  return result;
}

/** Drop autosaves older than the plan's history window (and beyond the per-project cap). */
export async function pruneAutosaves(app: FastifyInstance, project: ProjectRow): Promise<number> {
  const { entitlements } = await contextPlan(app, { userId: project.userId, teamId: project.teamId });
  const cutoff = new Date(app.now().getTime() - entitlements.versionHistoryDays * 86_400_000);
  const keep = project.currentVersionId ?? '00000000-0000-0000-0000-000000000000';
  const old = await app.db
    .delete(schema.projectVersions)
    .where(
      and(
        eq(schema.projectVersions.projectId, project.id),
        eq(schema.projectVersions.autosave, true),
        lt(schema.projectVersions.createdAt, cutoff),
        ne(schema.projectVersions.id, keep),
      ),
    )
    .returning({ id: schema.projectVersions.id });
  const overflow = await app.db.execute(sql`
    DELETE FROM project_versions WHERE id IN (
      SELECT id FROM project_versions
      WHERE project_id = ${project.id} AND autosave = true AND id <> ${keep}
      ORDER BY created_at DESC, id DESC
      OFFSET ${MAX_AUTOSAVES_PER_PROJECT}
    )`);
  return old.length + (overflow.rowCount ?? 0);
}

export async function listVersions(
  app: FastifyInstance,
  project: ProjectRow,
  q: { cursor?: string; limit: number },
): Promise<{ items: VersionRow[]; nextCursor: string | null }> {
  const cursor = decodeCursor(q.cursor);
  const { entitlements } = await contextPlan(app, { userId: project.userId, teamId: project.teamId });
  const cutoff = new Date(app.now().getTime() - entitlements.versionHistoryDays * 86_400_000);
  const rows = await app.db
    .select()
    .from(schema.projectVersions)
    .where(
      and(
        eq(schema.projectVersions.projectId, project.id),
        // Autosaves beyond the plan's history window are hidden (and pruned on the next save).
        sql`(${schema.projectVersions.autosave} = false OR ${schema.projectVersions.createdAt} >= ${cutoff} OR ${schema.projectVersions.id} = ${project.currentVersionId ?? '00000000-0000-0000-0000-000000000000'})`,
        beforeCursor(cursor, schema.projectVersions.createdAt, schema.projectVersions.id),
      ),
    )
    .orderBy(desc(schema.projectVersions.createdAt), desc(schema.projectVersions.id))
    .limit(q.limit + 1);
  return page(rows, q.limit, (r) => encodeCursor(r));
}

export function restoreLabel(v: VersionRow): string {
  return `بازگردانی نسخهٔ ${formatJalali(v.createdAt, 'YYYY/MM/DD HH:mm')}`;
}

export function aspectLabel(aspect: Aspect): string {
  return `تغییر نسبت تصویر به ${toPersianDigits(aspect)}`;
}

export async function softDeleteProject(app: FastifyInstance, project: ProjectRow): Promise<void> {
  await app.db.update(schema.projects).set({ deletedAt: app.now() }).where(eq(schema.projects.id, project.id));
}
