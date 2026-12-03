/*
 * Marketplace templates (`mp.<slug>`) exist only in the database. A bought template must show up
 * in the export, and a template the worker cannot resolve must fail the render (no blank video
 * that still consumes quota / HD tokens).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@tadvingari/db';
import { frameStats, grabGrayFrame } from '@tadvingari/renderer';
import type { ProjectDoc } from '@tadvingari/shared';
import { getTemplate } from '@tadvingari/templates';
import { collectRenderAssetIds, loadRenderTemplates, waitForPendingHooks } from '../src/index';
import { assetPath, assetRow, balanceOf, createHarness, createJob, createUser, createUserProject, HAS_BROWSER, reservationRow, run, type Harness, type TestUser } from './helpers';

const MP_ID = 'mp.test-white-band';
/** A full-width white band across the middle of the frame (black background elsewhere). */
const MP_HTML = '<div id="{{instanceId}}-band" style="position:absolute;left:0;top:35%;width:100%;height:30%;background:#ffffff"></div>';
const BAND = { x: 0.1, y: 0.42, w: 0.8, h: 0.16 };
const OUTSIDE = { x: 0.1, y: 0.8, w: 0.8, h: 0.1 };

let h: Harness;
let author: TestUser;
let buyer: TestUser;

function mpDoc(templateId: string, duration = 1): ProjectDoc {
  return {
    schemaVersion: 1,
    aspect: '9:16',
    fps: 30,
    duration,
    background: '#000000',
    tracks: [{ id: 'm', kind: 'motion', clips: [{ id: 'mp1', kind: 'motion', templateId, params: {}, start: 0, duration }] }],
  };
}

beforeAll(async () => {
  h = await createHarness('wrendermp');
  author = await createUser(h);
  buyer = await createUser(h, { tokens: 100 });
  const base = getTemplate('motion.lower-third')!.meta;
  await h.tdb.db.insert(schema.marketplaceTemplates).values([
    { authorId: author.id, templateId: MP_ID, meta: { ...base, id: MP_ID, nameFa: 'نوار سفید', premium: false }, sourceHtml: MP_HTML, priceTokens: 10, status: 'approved' },
    {
      authorId: author.id,
      templateId: 'mp.test-draft',
      meta: { ...base, id: 'mp.test-draft', nameFa: 'پیش‌نویس', premium: false, params: [{ type: 'image', key: 'photo', labelFa: 'عکس', default: '' }] },
      sourceHtml: '<div>draft</div>',
      priceTokens: 0,
      status: 'draft',
    },
  ]);
});

afterAll(async () => {
  await waitForPendingHooks();
  await h?.close();
});

describe('marketplace templates in server renders', () => {
  it('resolves approved marketplace templates (built-ins included), never unapproved ones', async () => {
    const doc = mpDoc(MP_ID);
    doc.tracks.push({ id: 'm2', kind: 'motion', clips: [{ id: 'd1', kind: 'motion', templateId: 'mp.test-draft', params: { photo: 'x' }, start: 0, duration: 1 }] });
    doc.tracks.push({ id: 'm3', kind: 'motion', clips: [{ id: 'b1', kind: 'motion', templateId: 'motion.lower-third', params: {}, start: 0, duration: 1 }] });
    const lookup = await loadRenderTemplates(h.tdb.db, doc);
    expect(lookup.get(MP_ID)?.meta.nameFa).toBe('نوار سفید');
    expect(lookup.get(MP_ID)!.render({ instanceId: 'm0_0i' } as never).html).toContain('id="m0_0i-band"');
    expect(lookup.get('motion.lower-third')).toBe(getTemplate('motion.lower-third'));
    expect(lookup.get('mp.test-draft')).toBeUndefined();
    // image params are collected only for templates the render can resolve
    expect(collectRenderAssetIds(doc, lookup)).not.toContain('x');
  });

  it('fails the render (no quota, reservation released) when a motion template cannot be resolved', async () => {
    const { projectId, versionId } = await createUserProject(h, buyer, mpDoc('mp.test-draft'));
    const before = await balanceOf(h, buyer.walletId);
    const job = await createJob(h, buyer, 'render', { projectId, versionId, quality: '1080p', watermark: false }, { projectId, reserved: 10 });
    const res = await run(h, job.payload, 3);
    expect(res.row.status).toBe('failed');
    expect((res.row.error as { code: string; message: string }).code).toBe('RENDER_INVALID_PROJECT');
    expect((res.row.error as { message: string }).message).toContain('mp.test-draft');
    expect((await reservationRow(h, job.reservationId!)).status).toBe('released');
    expect((await balanceOf(h, buyer.walletId)).balance).toBe(before.balance);
    const usage = await h.tdb.db.select().from(schema.renderUsage).where(eq(schema.renderUsage.userId, buyer.id));
    expect(usage).toHaveLength(0);
  });

  it.skipIf(!HAS_BROWSER)('renders a bought marketplace template into the exported video', async () => {
    const { projectId, versionId } = await createUserProject(h, buyer, mpDoc(MP_ID));
    const job = await createJob(h, buyer, 'render', { projectId, versionId, quality: '720p', watermark: true }, { projectId });
    const res = await run(h, job.payload);
    expect(res.row.error).toBeNull();
    expect(res.row.status).toBe('succeeded');
    const out = res.row.output as { assetId: string };
    const file = assetPath(h, await assetRow(h, out.assetId));
    const frame = await grabGrayFrame(file, 0.5, { width: 180 });
    expect(frameStats(frame, BAND).mean).toBeGreaterThan(200);
    expect(frameStats(frame, OUTSIDE).mean).toBeLessThan(40);
  }, 240_000);
});
