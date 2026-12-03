import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@tadvingari/db';
import type { CaptionSegment, ProjectDoc } from '@tadvingari/shared';
import { createEditorTestApp, testVideo, type EditorTestApp, type EditorUser } from './editor-helpers';

/*
 * Opt-in caption corrections (roadmap risk «کیفیت پایین زیرنویس فارسی»): consent endpoints, the
 * save hook that stores corrected segments in media time, team projects and revocation, and the
 * admin training export.
 */

let t: EditorTestApp;
let user: EditorUser;
let admin: EditorUser;
let assetId: string;

const TRANSCRIPT: CaptionSegment[] = [
  { id: 's1', start: 0.2, end: 1.2, words: [{ text: 'سلام', start: 0.2, end: 0.6 }, { text: 'دوستان', start: 0.7, end: 1.2 }] },
  { id: 's2', start: 1.5, end: 2.6, words: [{ text: 'امروز', start: 1.5, end: 1.9 }, { text: 'تخفیف', start: 2.0, end: 2.6 }] },
];

async function projectWithTranscript(u: EditorUser, teamId?: string) {
  const headers = teamId ? { ...u.headers, 'x-team-id': teamId } : u.headers;
  let source = assetId;
  if (teamId) {
    const up = await t.uploadFile(u, { data: await testVideo(3, 180, 320), filename: 'team.mp4', mime: 'video/mp4', kind: 'video' }, { 'x-team-id': teamId });
    expect(up.statusCode, up.body).toBe(200);
    source = up.json().asset.id as string;
  }
  const res = await t.app.inject({ method: 'POST', url: '/v1/projects', headers, payload: { assetId: source } });
  expect(res.statusCode, res.body).toBe(201);
  const body = res.json() as { project: { id: string }; version: { id: string }; doc: ProjectDoc };
  const [tr] = await t.db
    .insert(schema.transcripts)
    .values({ assetId: source, projectId: body.project.id, userId: u.id, language: 'fa', provider: 'mock', segments: TRANSCRIPT, text: 'سلام دوستان امروز تخفیف', wordCount: 4 })
    .returning();
  return { ...body, transcriptId: tr!.id, headers };
}

/** The project doc with captions = the transcript on the timeline, `s2` edited by the user. */
function editedDoc(doc: ProjectDoc, fixed: string): ProjectDoc {
  const clip = doc.tracks[0]!.clips[0]! as { start: number; mediaStart: number };
  const shift = clip.start - clip.mediaStart;
  const segments = TRANSCRIPT.map((s) => ({ ...s, start: s.start + shift, end: s.end + shift, words: s.words.map((w) => ({ ...w, start: w.start + shift, end: w.end + shift })) }));
  segments[1]!.words[1]!.text = fixed;
  return { ...structuredClone(doc), captions: { styleId: 'caption.classic', position: 'bottom', fontScale: 1, enabled: true, segments } };
}

async function transcript(id: string) {
  const [row] = await t.db.select().from(schema.transcripts).where(eq(schema.transcripts.id, id));
  return row!;
}

beforeAll(async () => {
  t = await createEditorTestApp('captcorr');
  user = await t.createUser();
  admin = await t.createUser({ role: 'admin' });
  const res = await t.uploadFile(user, { data: await testVideo(3, 180, 320), filename: 'clip.mp4', mime: 'video/mp4', kind: 'video' });
  expect(res.statusCode, res.body).toBe(200);
  assetId = res.json().asset.id as string;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('caption corrections', () => {
  it('stores nothing without consent', async () => {
    const consent = await t.app.inject({ method: 'GET', url: '/v1/users/me/data-consent', headers: user.headers });
    expect(consent.json()).toEqual({ captionCorrections: false, grantedAt: null });
    const p = await projectWithTranscript(user);
    const save = await t.app.inject({ method: 'PUT', url: `/v1/projects/${p.project.id}/doc`, headers: user.headers, payload: { doc: editedDoc(p.doc, 'تخفیفی'), baseVersionId: p.version.id } });
    expect(save.statusCode, save.body).toBe(200);
    const row = await transcript(p.transcriptId);
    expect(row.corrections).toBeNull();
    expect(row.correctionConsent).toBe(false);
  });

  it('keeps corrected segments in media time once the user consents, and the admin can export them', async () => {
    const grant = await t.app.inject({ method: 'PUT', url: '/v1/users/me/data-consent', headers: user.headers, payload: { captionCorrections: true } });
    expect(grant.statusCode, grant.body).toBe(200);
    expect(grant.json()).toMatchObject({ captionCorrections: true, erasedTranscripts: 0 });
    expect(grant.json().grantedAt).toBeTruthy();

    const p = await projectWithTranscript(user);
    const save = await t.app.inject({ method: 'PUT', url: `/v1/projects/${p.project.id}/doc`, headers: user.headers, payload: { doc: editedDoc(p.doc, 'ویژه'), baseVersionId: p.version.id } });
    expect(save.statusCode, save.body).toBe(200);
    const row = await transcript(p.transcriptId);
    expect(row.correctionConsent).toBe(true);
    expect(row.correctedWords).toBe(1);
    expect(row.corrections).toEqual([{ segmentId: 's2', start: 1.5, end: 2.6, original: 'امروز تخفیف', corrected: 'امروز ویژه', editedWords: 1 }]);

    // Reverting the edit removes the stored correction.
    const revert = await t.app.inject({
      method: 'PUT',
      url: `/v1/projects/${p.project.id}/doc`,
      headers: user.headers,
      payload: { doc: editedDoc(p.doc, 'تخفیف'), baseVersionId: save.json().version.id },
    });
    expect(revert.statusCode, revert.body).toBe(200);
    expect((await transcript(p.transcriptId)).corrections).toBeNull();
    const again = await t.app.inject({
      method: 'PUT',
      url: `/v1/projects/${p.project.id}/doc`,
      headers: user.headers,
      payload: { doc: editedDoc(p.doc, 'ویژه'), baseVersionId: revert.json().version.id },
    });
    expect(again.statusCode, again.body).toBe(200);

    const forbidden = await t.app.inject({ method: 'GET', url: '/v1/admin/stt-corrections', headers: user.headers });
    expect(forbidden.statusCode).toBe(403);
    const list = await t.app.inject({ method: 'GET', url: '/v1/admin/stt-corrections?language=fa', headers: admin.headers });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().items).toHaveLength(1);
    expect(list.json().items[0]).toMatchObject({ transcriptId: p.transcriptId, assetId, language: 'fa', provider: 'mock', correctedWords: 1 });
    expect(list.json().items[0].storageKey).toBeTruthy();

    const jsonl = await t.app.inject({ method: 'GET', url: '/v1/admin/stt-corrections.jsonl', headers: admin.headers });
    expect(jsonl.statusCode).toBe(200);
    expect(jsonl.headers['content-type']).toContain('application/x-ndjson');
    const lines = jsonl.body.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines).toEqual([expect.objectContaining({ transcriptId: p.transcriptId, start: 1.5, end: 2.6, original: 'امروز تخفیف', corrected: 'امروز ویژه' })]);

    const summary = await t.app.inject({ method: 'GET', url: '/v1/admin/stt-corrections/summary', headers: admin.headers });
    expect(summary.json()).toMatchObject({ consentingUsers: 1, transcripts: 1, segments: 1, correctedWords: 1, words: 4, observedWerPct: 25 });
  });

  it('never uses team projects', async () => {
    const teamId = await t.createTeam(user, { plan: 'business' });
    const p = await projectWithTranscript(user, teamId);
    const save = await t.app.inject({ method: 'PUT', url: `/v1/projects/${p.project.id}/doc`, headers: p.headers, payload: { doc: editedDoc(p.doc, 'ویژه'), baseVersionId: p.version.id } });
    expect(save.statusCode, save.body).toBe(200);
    expect((await transcript(p.transcriptId)).corrections).toBeNull();
  });

  it('revoking consent erases the stored corrections and hides them from the export', async () => {
    const revoke = await t.app.inject({ method: 'PUT', url: '/v1/users/me/data-consent', headers: user.headers, payload: { captionCorrections: false } });
    expect(revoke.statusCode, revoke.body).toBe(200);
    expect(revoke.json()).toMatchObject({ captionCorrections: false, grantedAt: null, erasedTranscripts: 1 });
    const rows = await t.db.select().from(schema.transcripts).where(eq(schema.transcripts.userId, user.id));
    expect(rows.every((r) => r.corrections === null && !r.correctionConsent)).toBe(true);
    const list = await t.app.inject({ method: 'GET', url: '/v1/admin/stt-corrections', headers: admin.headers });
    expect(list.json().items).toEqual([]);
    const audit = await t.db.select().from(schema.auditLog).where(eq(schema.auditLog.actorId, user.id));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['user.caption_data_consent_granted', 'user.caption_data_consent_revoked']));
  });

  it('rejects a malformed consent body', async () => {
    const bad = await t.app.inject({ method: 'PUT', url: '/v1/users/me/data-consent', headers: user.headers, payload: { captionCorrections: 'yes' } });
    expect(bad.statusCode).toBe(400);
  });
});
