import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@tadvingari/db';
import { PRIORITY } from '@tadvingari/queue';
import type { ProjectDoc } from '@tadvingari/shared';
import { createEditorTestApp, setUserPlan, testVideo, type EditorTestApp, type EditorUser } from './editor-helpers';

/*
 * Projects: create from an uploaded video, autosave with optimistic concurrency + coalescing,
 * named versions / restore, duplicate, one-click aspect change, and export → render job.
 */

let t: EditorTestApp;
let user: EditorUser;
let assetId: string;

async function uploadVideo(u: EditorUser): Promise<string> {
  const video = await testVideo(3, 180, 320);
  const res = await t.uploadFile(u, { data: video, filename: 'سفر شمال.mp4', mime: 'video/mp4', kind: 'video' });
  expect(res.statusCode).toBe(200);
  return res.json().asset.id as string;
}

async function createFromAsset(u: EditorUser, id: string) {
  const res = await t.app.inject({ method: 'POST', url: '/v1/projects', headers: u.headers, payload: { assetId: id } });
  expect(res.statusCode).toBe(201);
  return res.json() as { project: { id: string; title: string; currentVersionId: string }; version: { id: string }; doc: ProjectDoc };
}

let editSeq = 0;
/** A distinct edit of the doc (changes the main clip's volume). */
function renamed(doc: ProjectDoc, _tag: string): ProjectDoc {
  editSeq += 1;
  const next = structuredClone(doc);
  (next.tracks[0]!.clips[0]! as { volume: number }).volume = 1 + editSeq / 100;
  return next;
}

beforeAll(async () => {
  t = await createEditorTestApp('projects');
  user = await t.createUser();
  assetId = await uploadVideo(user);
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('projects', () => {
  it('creates a 9:16 project from an uploaded video', async () => {
    const { project, doc, version } = await createFromAsset(user, assetId);
    expect(project.title).toBe('سفر شمال');
    expect(doc.aspect).toBe('9:16');
    expect(doc.duration).toBeGreaterThan(2.5);
    const clip = doc.tracks[0]!.clips[0]! as { kind: string; assetId: string; fit: string };
    expect(clip.kind).toBe('video');
    expect(clip.assetId).toBe(assetId);
    expect(clip.fit).toBe('cover');
    expect(project.currentVersionId).toBe(version.id);

    const list = await t.app.inject({ method: 'GET', url: '/v1/projects', headers: user.headers });
    expect(list.json().items.map((p: { id: string }) => p.id)).toContain(project.id);

    const other = await t.createUser();
    const peek = await t.app.inject({ method: 'GET', url: `/v1/projects/${project.id}`, headers: other.headers });
    expect(peek.statusCode).toBe(404);
    // Someone else's asset cannot seed a project.
    const steal = await t.app.inject({ method: 'POST', url: '/v1/projects', headers: other.headers, payload: { assetId } });
    expect(steal.statusCode).toBe(404);
  });

  it('autosaves with optimistic concurrency and 2-minute coalescing', async () => {
    const { project, doc, version: initial } = await createFromAsset(user, assetId);
    const base = Date.now();
    t.clock.now = new Date(base);
    try {
      const a = await t.app.inject({ method: 'PUT', url: `/v1/projects/${project.id}/doc`, headers: user.headers, payload: { doc: renamed(doc, 'a'), baseVersionId: initial.id } });
      expect(a.statusCode, a.body).toBe(200);
      expect(a.json().coalesced).toBe(false);
      const v1 = a.json().version.id as string;

      // A stale editor (still on the initial version) gets a conflict with the current version id.
      const stale = await t.app.inject({ method: 'PUT', url: `/v1/projects/${project.id}/doc`, headers: user.headers, payload: { doc: renamed(doc, 'stale'), baseVersionId: initial.id } });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().error.code).toBe('VERSION_CONFLICT');
      expect(stale.json().error.details.currentVersionId).toBe(v1);
      expect(stale.json().error.messageFa).toBeTruthy();

      t.clock.now = new Date(base + 60_000);
      const b = await t.app.inject({ method: 'PUT', url: `/v1/projects/${project.id}/doc`, headers: user.headers, payload: { doc: renamed(doc, 'b'), baseVersionId: v1 } });
      expect(b.statusCode).toBe(200);
      expect(b.json().coalesced).toBe(true);
      const v2 = b.json().version.id as string;
      expect(v2).not.toBe(v1);

      // The coalesced row replaced the previous autosave: the old id is gone.
      const old = await t.app.inject({ method: 'GET', url: `/v1/projects/${project.id}/versions/${v1}`, headers: user.headers });
      expect(old.statusCode).toBe(404);

      t.clock.now = new Date(base + 4 * 60_000);
      const c = await t.app.inject({ method: 'PUT', url: `/v1/projects/${project.id}/doc`, headers: user.headers, payload: { doc: renamed(doc, 'c'), baseVersionId: v2 } });
      expect(c.json().coalesced).toBe(false);
      const v3 = c.json().version.id as string;

      t.clock.now = new Date(base + 5 * 60_000);
      const named = await t.app.inject({ method: 'POST', url: `/v1/projects/${project.id}/versions`, headers: user.headers, payload: { doc: renamed(doc, 'named'), baseVersionId: v3, label: 'نسخهٔ نهایی' } });
      expect(named.statusCode).toBe(201);
      expect(named.json().version.label).toBe('نسخهٔ نهایی');

      const versions = await t.app.inject({ method: 'GET', url: `/v1/projects/${project.id}/versions`, headers: user.headers });
      const ids = versions.json().items.map((v: { id: string }) => v.id);
      expect(ids).toEqual([named.json().version.id, v3, v2, initial.id]);
      expect(versions.json().currentVersionId).toBe(named.json().version.id);

      // Restore the first version: becomes a new labelled version with the old doc.
      const restore = await t.app.inject({ method: 'POST', url: `/v1/projects/${project.id}/versions/${initial.id}/restore`, headers: user.headers, payload: {} });
      expect(restore.statusCode).toBe(200);
      expect(restore.json().version.label).toMatch(/بازگردانی/);
      expect(restore.json().doc.tracks).toHaveLength(doc.tracks.length);
    } finally {
      t.clock.now = null;
    }
  });

  it('rejects docs referencing assets of another user', async () => {
    const { project, doc, version } = await createFromAsset(user, assetId);
    const other = await t.createUser();
    const foreign = await uploadVideo(other);
    const bad = structuredClone(doc) as ProjectDoc;
    (bad.tracks[0]!.clips[0]! as { assetId: string }).assetId = foreign;
    const res = await t.app.inject({ method: 'PUT', url: `/v1/projects/${project.id}/doc`, headers: user.headers, payload: { doc: bad, baseVersionId: version.id } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.messageFa).toBeTruthy();
  }, 30_000);

  it('changes the aspect ratio with a re-layout', async () => {
    const { project, version } = await createFromAsset(user, assetId);
    const res = await t.app.inject({ method: 'POST', url: `/v1/projects/${project.id}/aspect`, headers: user.headers, payload: { aspect: '16:9', baseVersionId: version.id } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.changed).toBe(true);
    expect(body.doc.aspect).toBe('16:9');
    // A portrait video in a landscape frame is letterboxed instead of cropped.
    expect(body.doc.tracks[0].clips[0].fit).toBe('contain');
    expect(body.version.label).toMatch(/۱۶:۹|16:9/);
    expect(Array.isArray(body.warnings)).toBe(true);

    const same = await t.app.inject({ method: 'POST', url: `/v1/projects/${project.id}/aspect`, headers: user.headers, payload: { aspect: '16:9' } });
    expect(same.json().changed).toBe(false);

    const back = await t.app.inject({ method: 'POST', url: `/v1/projects/${project.id}/aspect`, headers: user.headers, payload: { aspect: '9:16' } });
    expect(back.json().doc.tracks[0].clips[0].fit).toBe('cover');
  });

  it('duplicates and deletes projects', async () => {
    const { project } = await createFromAsset(user, assetId);
    const dup = await t.app.inject({ method: 'POST', url: `/v1/projects/${project.id}/duplicate`, headers: user.headers, payload: {} });
    expect(dup.statusCode).toBe(201);
    expect(dup.json().project.id).not.toBe(project.id);
    expect(dup.json().project.title).toMatch(/کپی/);
    const del = await t.app.inject({ method: 'DELETE', url: `/v1/projects/${project.id}`, headers: user.headers });
    expect(del.statusCode).toBe(200);
    const gone = await t.app.inject({ method: 'GET', url: `/v1/projects/${project.id}`, headers: user.headers });
    expect(gone.statusCode).toBe(404);
    // An asset used by a live project cannot be deleted without force.
    const delAsset = await t.app.inject({ method: 'DELETE', url: `/v1/assets/${assetId}`, headers: user.headers });
    expect(delAsset.statusCode).toBe(409);
  });

  it('creates a project from a motion template', async () => {
    const list = await t.app.inject({ method: 'GET', url: '/v1/templates?kind=motion&premium=false&limit=1' });
    const tpl = list.json().items[0];
    expect(tpl).toBeTruthy();
    const res = await t.app.inject({ method: 'POST', url: '/v1/projects', headers: user.headers, payload: { templateId: tpl.id, aspect: '1:1' } });
    expect(res.statusCode).toBe(201);
    expect(res.json().doc.aspect).toBe('1:1');
    expect(res.json().project.title).toBe(tpl.nameFa);
  });
});

describe('export', () => {
  it('free 720p: watermark, normal priority, no tokens', async () => {
    const { project } = await createFromAsset(user, assetId);
    const res = await t.app.inject({ method: 'POST', url: `/v1/projects/${project.id}/export`, headers: user.headers, payload: { quality: '720p' } });
    expect(res.statusCode).toBe(202);
    const body = res.json();
    expect(body.watermark).toBe(true);
    expect(body.reservedTokens).toBe(0);
    expect(body.job.type).toBe('render');
    expect(body.job.status).toBe('queued');

    const qjob = await t.queueJob('render', body.job.id);
    expect(qjob).toBeTruthy();
    expect(qjob!.opts.priority).toBe(PRIORITY.normal);
    expect(qjob!.data.input).toMatchObject({ projectId: project.id, quality: '720p', watermark: true });

    // The exported version is pinned (never coalesced away).
    const [ver] = await t.db.select().from(schema.projectVersions).where(eq(schema.projectVersions.id, (qjob!.data.input as { versionId: string }).versionId));
    expect(ver!.autosave).toBe(false);

    const exports = await t.app.inject({ method: 'GET', url: `/v1/projects/${project.id}/exports`, headers: user.headers });
    expect(exports.json().items.map((j: { id: string }) => j.id)).toContain(body.job.id);
  });

  it('free 1080p needs explicit token payment, then reserves without watermark', async () => {
    const { project } = await createFromAsset(user, assetId);
    const est = await t.app.inject({ method: 'GET', url: `/v1/projects/${project.id}/export/estimate?quality=1080p`, headers: user.headers });
    expect(est.statusCode).toBe(200);
    expect(est.json()).toMatchObject({ quality: '1080p', watermark: false, requiresTokens: true, tokens: 1 });

    const ask = await t.app.inject({ method: 'POST', url: `/v1/projects/${project.id}/export`, headers: user.headers, payload: { quality: '1080p' } });
    expect(ask.statusCode).toBe(409);
    expect(ask.json().error.code).toBe('CONFIRMATION_REQUIRED');
    expect(ask.json().error.details.tokens).toBe(1);

    const pay = await t.app.inject({ method: 'POST', url: `/v1/projects/${project.id}/export`, headers: user.headers, payload: { quality: '1080p', payWithTokens: true } });
    expect(pay.statusCode).toBe(202);
    expect(pay.json().watermark).toBe(false);
    expect(pay.json().reservedTokens).toBe(1);
    const qjob = await t.queueJob('render', pay.json().job.id);
    expect(qjob!.data.input).toMatchObject({ quality: '1080p', watermark: false });
    expect(qjob!.data.reservationId).toBeTruthy();

    // Cancel releases the reservation.
    const cancel = await t.app.inject({ method: 'POST', url: `/v1/jobs/${pay.json().job.id}/cancel`, headers: user.headers });
    expect(cancel.statusCode).toBe(200);
    expect(cancel.json().job.status).toBe('canceled');
    const [res] = await t.db.select().from(schema.tokenReservations).where(eq(schema.tokenReservations.id, qjob!.data.reservationId!));
    expect(res!.status).toBe('released');
  });

  it('pro 1080p is included, without watermark and with high priority', async () => {
    const pro = await t.createUser();
    await setUserPlan(t.db, pro.id, 'pro');
    const id = await uploadVideo(pro);
    const { project } = await createFromAsset(pro, id);
    const res = await t.app.inject({ method: 'POST', url: `/v1/projects/${project.id}/export`, headers: pro.headers, payload: { quality: '1080p' } });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ watermark: false, reservedTokens: 0, quality: '1080p' });
    const qjob = await t.queueJob('render', res.json().job.id);
    expect(qjob!.opts.priority).toBe(PRIORITY.high);
  }, 30_000);

  it('refuses to export an empty project', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/v1/projects', headers: user.headers, payload: {} });
    const id = res.json().project.id as string;
    const exp = await t.app.inject({ method: 'POST', url: `/v1/projects/${id}/export`, headers: user.headers, payload: { quality: '720p' } });
    expect(exp.statusCode).toBe(409);
    expect(exp.json().error.messageFa).toBeTruthy();
  });
});
