import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@tadvingari/db';
import { ALL_TEMPLATES } from '@tadvingari/templates';
import { createEditorTestApp, multipartBody, pathOf, setUserPlan, type EditorTestApp, type EditorUser } from './editor-helpers';

/* Templates catalog (+ marketplace merge and plan locks), music library (+ admin upload), brand kits. */

let t: EditorTestApp;
let user: EditorUser;

beforeAll(async () => {
  t = await createEditorTestApp('catalog');
  user = await t.createUser();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

/** 16-bit mono PCM WAV with a sine tone. */
function wav(seconds: number, hz = 440, rate = 8000): Buffer {
  const n = Math.floor(seconds * rate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 12000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

describe('templates', () => {
  const premium = ALL_TEMPLATES.find((d) => d.meta.premium && d.meta.kind !== 'caption')!;
  const free = ALL_TEMPLATES.find((d) => !d.meta.premium && d.meta.kind === 'motion')!;

  it('lists and searches the catalog with filters', async () => {
    const all = await t.app.inject({ method: 'GET', url: '/v1/templates?limit=100' });
    expect(all.statusCode).toBe(200);
    expect(all.json().total).toBeGreaterThanOrEqual(ALL_TEMPLATES.length);

    const captions = await t.app.inject({ method: 'GET', url: '/v1/templates?kind=caption&limit=100' });
    expect(captions.json().items.length).toBeGreaterThan(0);
    expect(captions.json().items.every((x: { kind: string }) => x.kind === 'caption')).toBe(true);

    const search = await t.app.inject({ method: 'GET', url: `/v1/templates?q=${encodeURIComponent(free.meta.nameFa)}` });
    expect(search.json().items[0].id).toBe(free.meta.id);

    const wide = await t.app.inject({ method: 'GET', url: '/v1/templates?aspect=16:9&limit=100' });
    expect(wide.json().items.every((x: { aspects: string[] }) => x.aspects.includes('16:9'))).toBe(true);

    const bad = await t.app.inject({ method: 'GET', url: '/v1/templates?kind=nope' });
    expect(bad.statusCode).toBe(400);
  });

  it('locks premium templates for Free viewers and unlocks them for Pro', async () => {
    const anon = await t.app.inject({ method: 'GET', url: `/v1/templates/${premium.meta.id}` });
    expect(anon.statusCode).toBe(200);
    const tpl = anon.json().template;
    expect(tpl.lock).toMatchObject({ locked: true, reason: 'premium' });
    expect(tpl.params).toEqual(premium.meta.params);
    expect(tpl.paramsSchema.type).toBe('object');

    const usable = await t.app.inject({ method: 'GET', url: '/v1/templates?usableOnly=true&limit=100' });
    expect(usable.json().items.some((x: { premium: boolean }) => x.premium)).toBe(false);

    const denied = await t.app.inject({ method: 'POST', url: '/v1/projects', headers: user.headers, payload: { templateId: premium.meta.id } });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error.messageFa).toBeTruthy();

    const pro = await t.createUser();
    await setUserPlan(t.db, pro.id, 'pro');
    const proView = await t.app.inject({ method: 'GET', url: `/v1/templates/${premium.meta.id}`, headers: pro.headers });
    expect(proView.json().template.lock.locked).toBe(false);
    const ok = await t.app.inject({ method: 'POST', url: '/v1/projects', headers: pro.headers, payload: { templateId: premium.meta.id } });
    expect(ok.statusCode).toBe(201);

    const missing = await t.app.inject({ method: 'GET', url: '/v1/templates/does.not-exist' });
    expect(missing.statusCode).toBe(404);
  });

  it('serves featured shelves, categories and a preview doc', async () => {
    const featured = await t.app.inject({ method: 'GET', url: '/v1/templates/featured?date=2027-03-10' });
    expect(featured.statusCode).toBe(200);
    expect(featured.json().sections.length).toBeGreaterThan(0);
    expect(featured.json().monthNameFa).toBeTruthy();

    const cats = await t.app.inject({ method: 'GET', url: '/v1/templates/categories' });
    expect(cats.json().categories.length).toBeGreaterThan(0);
    expect(cats.json().occasions.length).toBeGreaterThan(0);

    const doc = await t.app.inject({ method: 'GET', url: `/v1/templates/${free.meta.id}/doc?aspect=${encodeURIComponent(free.meta.aspects[0]!)}` });
    expect(doc.statusCode).toBe(200);
    expect(doc.json().doc.aspect).toBe(free.meta.aspects[0]);
  });

  it('merges approved marketplace templates and gates paid ones behind a purchase', async () => {
    const author = await t.createUser();
    const meta = { ...free.meta, id: 'mp.test-sale-banner', nameFa: 'بنر حراج بازارچه', premium: false };
    await t.db.insert(schema.marketplaceTemplates).values([
      { authorId: author.id, templateId: meta.id, meta, sourceHtml: '<div id="{{instanceId}}">حراج</div>', priceTokens: 5, status: 'approved' },
      { authorId: author.id, templateId: 'mp.test-draft', meta: { ...meta, id: 'mp.test-draft', nameFa: 'پیش‌نویس' }, priceTokens: 0, status: 'draft' },
    ]);
    const list = await t.app.inject({ method: 'GET', url: '/v1/templates?source=marketplace&limit=100', headers: user.headers });
    const ids = list.json().items.map((x: { id: string }) => x.id);
    expect(ids).toContain(meta.id);
    expect(ids).not.toContain('mp.test-draft');
    const item = list.json().items.find((x: { id: string }) => x.id === meta.id);
    expect(item).toMatchObject({ source: 'marketplace', priceTokens: 5, lock: { locked: true, reason: 'purchase' } });

    const denied = await t.app.inject({ method: 'POST', url: '/v1/projects', headers: user.headers, payload: { templateId: meta.id } });
    expect(denied.statusCode).toBe(403);
    // The author can always use their own template.
    const own = await t.app.inject({ method: 'POST', url: '/v1/projects', headers: author.headers, payload: { templateId: meta.id } });
    expect(own.statusCode).toBe(201);
  });
});

describe('music', () => {
  it('lists the seeded library with filters', async () => {
    const all = await t.app.inject({ method: 'GET', url: '/v1/music?limit=100' });
    expect(all.statusCode).toBe(200);
    expect(all.json().total).toBeGreaterThanOrEqual(12);

    const sfx = await t.app.inject({ method: 'GET', url: '/v1/music?kind=sfx&limit=100' });
    expect(sfx.json().items.every((x: { kind: string }) => x.kind === 'sfx')).toBe(true);

    const calm = await t.app.inject({ method: 'GET', url: '/v1/music?mood=calm' });
    expect(calm.json().items.map((x: { slug: string }) => x.slug)).toEqual(['yalda-night']);
    expect(calm.json().items[0].moodLabelFa).toBeTruthy();

    const fast = await t.app.inject({ method: 'GET', url: '/v1/music?bpmMin=110&bpmMax=130&sort=bpm' });
    expect(fast.json().items.map((x: { slug: string }) => x.slug)).toEqual(['nowruz-spring', 'shop-upbeat']);

    const q = await t.app.inject({ method: 'GET', url: `/v1/music?q=${encodeURIComponent('یلدا')}` });
    expect(q.json().items.map((x: { slug: string }) => x.slug)).toContain('yalda-night');

    const facets = await t.app.inject({ method: 'GET', url: '/v1/music/facets' });
    expect(facets.statusCode).toBe(200);
  });

  it('locks premium tracks by the plan of the workspace in X-Team-Id', async () => {
    const member = await t.createUser();
    const owner = await t.createUser();
    const teamId = await t.createTeam(owner, { plan: 'business', members: [{ user: member, role: 'editor' }] });
    await t.app.db.update(schema.musicTracks).set({ premium: true }).where(eq(schema.musicTracks.slug, 'yalda-night'));
    try {
      const locked = (res: { json(): { items: { slug: string; locked: boolean }[] } }) => res.json().items.find((x) => x.slug === 'yalda-night')!.locked;
      const personal = await t.app.inject({ method: 'GET', url: '/v1/music?limit=100', headers: member.headers });
      expect(locked(personal)).toBe(true);
      const inTeam = await t.app.inject({ method: 'GET', url: '/v1/music?limit=100', headers: { ...member.headers, 'x-team-id': teamId } });
      expect(inTeam.statusCode).toBe(200);
      expect(locked(inTeam)).toBe(false);
      // Not a member: no access to that team's plan.
      const outsider = await t.app.inject({ method: 'GET', url: '/v1/music?limit=100', headers: { ...user.headers, 'x-team-id': teamId } });
      expect(outsider.statusCode).toBe(403);
    } finally {
      await t.app.db.update(schema.musicTracks).set({ premium: false }).where(eq(schema.musicTracks.slug, 'yalda-night'));
    }
  });

  it('admin upload requires a license and stores a playable preview', async () => {
    const admin = await t.createUser({ role: 'admin' });
    const audio = wav(2);

    const forbidden = multipartBody({ filename: 'tone.wav', mime: 'audio/wav', data: audio }, { title: 'Tone', artist: 'Test', license: 'CC0' });
    const notAdmin = await t.app.inject({ method: 'POST', url: '/v1/music', headers: { ...user.headers, 'content-type': forbidden.contentType }, payload: forbidden.body });
    expect(notAdmin.statusCode).toBe(403);

    const noLicense = multipartBody({ filename: 'tone.wav', mime: 'audio/wav', data: audio }, { title: 'Tone', artist: 'Test' });
    const missing = await t.app.inject({ method: 'POST', url: '/v1/music', headers: { ...admin.headers, 'content-type': noLicense.contentType }, payload: noLicense.body });
    expect(missing.statusCode).toBe(400);
    expect(JSON.stringify(missing.json().error.details)).toMatch(/license/);

    const good = multipartBody({ filename: 'tone.wav', mime: 'audio/wav', data: audio }, { title: 'Test Tone', titleFa: 'صدای آزمایشی', artist: 'Test', license: 'CC0', mood: 'calm', bpm: '60', tags: 'آزمایش,آرام' });
    const res = await t.app.inject({ method: 'POST', url: '/v1/music', headers: { ...admin.headers, 'content-type': good.contentType }, payload: good.body });
    expect(res.statusCode).toBe(201);
    const track = res.json().track;
    expect(track.slug).toMatch(/^test-tone/);
    expect(track).toMatchObject({ license: 'CC0', bpm: 60, tags: ['آزمایش', 'آرام'] });
    expect(track.durationSec).toBeGreaterThan(1.5);
    expect(track.previewUrl).toMatch(/\/v1\/files\//);
    const preview = await t.app.inject({ method: 'GET', url: pathOf(track.previewUrl), headers: { range: 'bytes=0-3' } });
    expect(preview.statusCode).toBe(206);
    expect(preview.rawPayload.toString('latin1')).toBe('RIFF');

    const audit = await t.db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, track.id));
    expect(audit.map((a) => a.action)).toContain('music.created');

    const del = await t.app.inject({ method: 'DELETE', url: `/v1/music/${track.id}`, headers: admin.headers });
    expect(del.statusCode).toBe(200);
    const hidden = await t.app.inject({ method: 'GET', url: `/v1/music/${track.id}` });
    expect(hidden.statusCode).toBe(404);
  });
});

describe('brand kits', () => {
  it('are gated by the Business plan', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/v1/brandkits', headers: user.headers, payload: { name: 'برند من', colors: ['#ff0066'] } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.messageFa).toMatch(/کسب‌وکار/);
  });

  it('team admins manage kits; members apply them to projects', async () => {
    const owner = await t.createUser();
    const editor = await t.createUser();
    const teamId = await t.createTeam(owner, { plan: 'business', members: [{ user: editor, role: 'editor' }] });
    const team = { 'x-team-id': teamId };

    const byEditor = await t.app.inject({ method: 'POST', url: '/v1/brandkits', headers: { ...editor.headers, ...team }, payload: { name: 'برند تیم' } });
    expect(byEditor.statusCode).toBe(403);

    const created = await t.app.inject({
      method: 'POST',
      url: '/v1/brandkits',
      headers: { ...owner.headers, ...team },
      payload: { name: 'برند تیم', colors: ['#ff0066', 'rgb(0, 0, 0)'], fonts: { heading: { family: 'Vazirmatn' } }, logoPosition: 'top-right', isDefault: true },
    });
    expect(created.statusCode).toBe(201);
    const kit = created.json().brandKit;
    expect(kit).toMatchObject({ name: 'برند تیم', teamId, isDefault: true, colors: ['#ff0066', 'rgb(0, 0, 0)'] });

    const second = await t.app.inject({ method: 'POST', url: '/v1/brandkits', headers: { ...owner.headers, ...team }, payload: { name: 'برند دوم', isDefault: true } });
    expect(second.statusCode).toBe(201);
    const list = await t.app.inject({ method: 'GET', url: '/v1/brandkits', headers: { ...editor.headers, ...team } });
    expect(list.json().items).toHaveLength(2);
    expect(list.json().items.filter((k: { isDefault: boolean }) => k.isDefault)).toHaveLength(1);

    const badColor = await t.app.inject({ method: 'PATCH', url: `/v1/brandkits/${kit.id}`, headers: owner.headers, payload: { colors: ['javascript:alert(1)'] } });
    expect(badColor.statusCode).toBe(400);
    const patched = await t.app.inject({ method: 'PATCH', url: `/v1/brandkits/${kit.id}`, headers: owner.headers, payload: { name: 'برند اصلی' } });
    expect(patched.json().brandKit.name).toBe('برند اصلی');

    const project = await t.app.inject({ method: 'POST', url: '/v1/projects', headers: { ...editor.headers, ...team }, payload: { title: 'تیزر تیم' } });
    expect(project.statusCode).toBe(201);
    const projectId = project.json().project.id as string;
    const apply = await t.app.inject({ method: 'POST', url: '/v1/brandkits/apply', headers: editor.headers, payload: { projectId, brandKitId: kit.id } });
    expect(apply.statusCode).toBe(200);
    expect(apply.json().doc.brandKitId).toBe(kit.id);
    expect(apply.json().version.label).toMatch(/کیت برند/);

    // Team kits are invisible outside the team.
    const stranger = await t.createUser();
    const peek = await t.app.inject({ method: 'GET', url: `/v1/brandkits/${kit.id}`, headers: stranger.headers });
    expect(peek.statusCode).toBe(404);

    const remove = await t.app.inject({ method: 'POST', url: '/v1/brandkits/apply', headers: editor.headers, payload: { projectId, brandKitId: null } });
    expect(remove.json().doc.brandKitId).toBeNull();

    const del = await t.app.inject({ method: 'DELETE', url: `/v1/brandkits/${kit.id}`, headers: owner.headers });
    expect(del.statusCode).toBe(200);
  });
});
