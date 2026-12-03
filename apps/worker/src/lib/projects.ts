import { totalCutDuration } from '@tadvingari/composer';
import { and, eq, isNull, schema, sql, type Database, type DbOrTx } from '@tadvingari/db';
import { AppError, computeContentDuration, isUuid, projectDocSchema, type Aspect, type ProjectDoc } from '@tadvingari/shared';
import type { JobOwner } from './owner';

export type ProjectRow = typeof schema.projects.$inferSelect;
export type VersionRow = typeof schema.projectVersions.$inferSelect;

const PROJECT_NOT_FOUND_FA = 'پروژه پیدا نشد.';

/** True when the job owner may edit the project (ownerless internal jobs may edit any). */
export function canUseProject(owner: JobOwner, project: Pick<ProjectRow, 'userId' | 'teamId'>): boolean {
  if (!owner.userId && !owner.teamId) return true;
  if (owner.teamId) return project.teamId === owner.teamId;
  return project.teamId === null && project.userId === owner.userId;
}

export async function loadProject(db: DbOrTx, owner: JobOwner, projectId: string): Promise<ProjectRow> {
  if (!isUuid(projectId)) throw new AppError('NOT_FOUND', { messageFa: PROJECT_NOT_FOUND_FA, details: { projectId } });
  const [row] = await db
    .select()
    .from(schema.projects)
    .where(and(eq(schema.projects.id, projectId), isNull(schema.projects.deletedAt)))
    .limit(1);
  if (!row || !canUseProject(owner, row)) throw new AppError('NOT_FOUND', { messageFa: PROJECT_NOT_FOUND_FA, details: { projectId } });
  return row;
}

/** Validate a stored document (old/corrupt docs fail with a 422-style AppError, never retried). */
export function parseDoc(raw: unknown): ProjectDoc {
  const parsed = projectDocSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError('VALIDATION_ERROR', {
      message: 'invalid project document',
      messageFa: 'سند پروژه معتبر نیست.',
      details: { issues: parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join('.'), message: i.message })) },
    });
  }
  return parsed.data;
}

/** The document of a specific version (must belong to the project) or of the current version. */
export async function loadVersion(db: DbOrTx, project: ProjectRow, versionId?: string | null): Promise<{ version: VersionRow | null; doc: ProjectDoc }> {
  const id = versionId ?? project.currentVersionId;
  if (!id) return { version: null, doc: emptyDocFor(project.aspect) };
  if (!isUuid(id)) throw new AppError('NOT_FOUND', { messageFa: 'نسخهٔ پروژه پیدا نشد.', details: { versionId: id } });
  const [version] = await db
    .select()
    .from(schema.projectVersions)
    .where(and(eq(schema.projectVersions.id, id), eq(schema.projectVersions.projectId, project.id)))
    .limit(1);
  if (!version) throw new AppError('NOT_FOUND', { messageFa: 'نسخهٔ پروژه پیدا نشد.', details: { versionId: id } });
  return { version, doc: parseDoc(version.doc) };
}

function emptyDocFor(aspect: Aspect): ProjectDoc {
  return { schemaVersion: 1, aspect, fps: 30, duration: 0, background: '#000000', tracks: [] };
}

/** Output length of a document: content (or declared) duration minus removed ranges. */
export function effectiveDuration(doc: ProjectDoc): number {
  const total = Math.max(doc.duration, computeContentDuration(doc));
  return Math.max(0, total - totalCutDuration(doc.cuts, total));
}

/** Keep `duration` ≥ the content so nothing is clipped, then validate. */
export function finalizeDoc(doc: ProjectDoc): ProjectDoc {
  const content = computeContentDuration(doc);
  const next = { ...doc, duration: Math.round(Math.max(doc.duration, content) * 1000) / 1000 };
  return parseDoc(next);
}

async function insertVersion(tx: DbOrTx, projectId: string, doc: ProjectDoc, label: string, createdById: string | null): Promise<string> {
  const [v] = await tx
    .insert(schema.projectVersions)
    .values({ projectId, doc, label, autosave: false, createdById })
    .returning({ id: schema.projectVersions.id });
  await tx
    .update(schema.projects)
    .set({ currentVersionId: v!.id, durationSec: effectiveDuration(doc), aspect: doc.aspect, updatedAt: sql`now()` })
    .where(eq(schema.projects.id, projectId));
  return v!.id;
}

/**
 * Apply `mutate` to the project's *latest* document and store the result as a new (non-autosave)
 * version. The project row is locked so concurrent saves are serialized; edits the user made
 * while the job ran are kept because the mutation runs on the newest version.
 */
export async function updateProjectDoc(
  db: Database,
  owner: JobOwner,
  projectId: string,
  label: string,
  mutate: (doc: ProjectDoc) => ProjectDoc,
): Promise<{ versionId: string; doc: ProjectDoc }> {
  return db.transaction(async (tx) => {
    await loadProject(tx, owner, projectId);
    const [locked] = await tx.select().from(schema.projects).where(eq(schema.projects.id, projectId)).for('update');
    const { doc } = await loadVersion(tx, locked!);
    const next = finalizeDoc(mutate(structuredClone(doc)));
    const versionId = await insertVersion(tx, projectId, next, label, owner.userId);
    return { versionId, doc: next };
  });
}

/**
 * Create a project owned by the job owner with `doc` as its first version. With `id` (derived from
 * the job id) the call is idempotent: a retried job gets the project its earlier attempt created
 * instead of a duplicate.
 */
export async function createProject(
  db: Database,
  owner: JobOwner & { userId: string },
  input: { title: string; doc: ProjectDoc; label: string; id?: string },
): Promise<{ projectId: string; versionId: string; doc: ProjectDoc }> {
  const doc = finalizeDoc(input.doc);
  return db.transaction(async (tx) => {
    const [p] = await tx
      .insert(schema.projects)
      .values({
        ...(input.id ? { id: input.id } : {}),
        ownerType: owner.teamId ? 'team' : 'user',
        userId: owner.userId,
        teamId: owner.teamId,
        title: input.title.slice(0, 120) || 'پروژهٔ جدید',
        aspect: doc.aspect,
        durationSec: effectiveDuration(doc),
      })
      .onConflictDoNothing({ target: schema.projects.id })
      .returning({ id: schema.projects.id });
    if (!p) {
      // Created by an earlier attempt of the same job: reuse it (and its first version).
      const [existing] = await tx.select().from(schema.projects).where(eq(schema.projects.id, input.id!)).for('update');
      if (!existing || !canUseProject(owner, existing)) throw new AppError('CONFLICT', { messageFa: 'شناسهٔ پروژه تکراری است.', details: { projectId: input.id } });
      if (existing.currentVersionId) {
        const { doc: storedDoc } = await loadVersion(tx, existing);
        return { projectId: existing.id, versionId: existing.currentVersionId, doc: storedDoc };
      }
      const versionId = await insertVersion(tx, existing.id, doc, input.label, owner.userId);
      return { projectId: existing.id, versionId, doc };
    }
    const versionId = await insertVersion(tx, p.id, doc, input.label, owner.userId);
    return { projectId: p.id, versionId, doc };
  });
}
