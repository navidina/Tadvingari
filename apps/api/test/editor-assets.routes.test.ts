import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema, sql } from '@tadvingari/db';
import { createEditorTestApp, multipartBody, pathOf, testVideo, type EditorTestApp, type EditorUser } from './editor-helpers';

/*
 * Asset upload flow against the local-disk storage driver:
 * init → signed multipart POST to /v1/files/:token → complete (sniff + ffprobe + limits + thumbnail),
 * then signed downloads with HTTP Range.
 */

let t: EditorTestApp;
let user: EditorUser;

beforeAll(async () => {
  t = await createEditorTestApp('assets');
  user = await t.createUser();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('asset upload flow', () => {
  let assetId: string;
  let video: Buffer;

  it('uploads a generated test video end to end', async () => {
    video = await testVideo(3, 180, 320);
    const init = await t.app.inject({ method: 'POST', url: '/v1/assets', headers: user.headers, payload: { kind: 'video', filename: 'کلیپ من.mp4', mime: 'video/mp4', sizeBytes: video.length } });
    expect(init.statusCode).toBe(201);
    const body = init.json();
    expect(body.asset.status).toBe('pending');
    expect(body.asset.url).toBeNull();
    expect(body.upload.method).toBe('POST');
    expect(body.upload.url).toMatch(/^http:\/\/api\.test\/v1\/files\//);
    expect(body.upload.fileField).toBe('file');
    assetId = body.asset.id;

    // Completing before the bytes exist is a conflict and leaves the asset pending.
    const early = await t.app.inject({ method: 'POST', url: `/v1/assets/${assetId}/complete`, headers: user.headers });
    expect(early.statusCode).toBe(409);

    const mp = multipartBody({ filename: 'clip.mp4', mime: 'video/mp4', data: video });
    const put = await t.app.inject({ method: 'POST', url: pathOf(body.upload.url), headers: { 'content-type': mp.contentType }, payload: mp.body });
    expect(put.statusCode).toBe(201);
    expect(put.json().sizeBytes).toBe(video.length);

    const done = await t.app.inject({ method: 'POST', url: `/v1/assets/${assetId}/complete`, headers: user.headers });
    expect(done.statusCode).toBe(200);
    const asset = done.json().asset;
    expect(asset.status).toBe('ready');
    expect(asset.mime).toBe('video/mp4');
    expect(asset.width).toBe(180);
    expect(asset.height).toBe(320);
    expect(asset.durationSec).toBeGreaterThan(2.5);
    expect(asset.durationSec).toBeLessThan(3.5);
    expect(asset.url).toMatch(/\/v1\/files\//);
    expect(asset.thumbnailUrl).toMatch(/\/v1\/files\//);

    const thumb = await t.app.inject({ method: 'GET', url: pathOf(asset.thumbnailUrl) });
    expect(thumb.statusCode).toBe(200);
    expect(thumb.headers['content-type']).toMatch(/image\/jpeg/);
    expect(thumb.rawPayload.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));

    // Completing again is idempotent.
    const again = await t.app.inject({ method: 'POST', url: `/v1/assets/${assetId}/complete`, headers: user.headers });
    expect(again.statusCode).toBe(200);
    expect(again.json().asset.status).toBe('ready');
  }, 60_000);

  it('serves the file with Range, HEAD and rejects forged tokens', async () => {
    const res = await t.app.inject({ method: 'GET', url: `/v1/assets/${assetId}`, headers: user.headers });
    expect(res.statusCode).toBe(200);
    const url = pathOf(res.json().asset.url);

    const full = await t.app.inject({ method: 'GET', url });
    expect(full.statusCode).toBe(200);
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(full.rawPayload.equals(video)).toBe(true);

    const part = await t.app.inject({ method: 'GET', url, headers: { range: 'bytes=0-99' } });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 0-99/${video.length}`);
    expect(part.rawPayload.length).toBe(100);
    expect(part.rawPayload.equals(video.subarray(0, 100))).toBe(true);

    const tail = await t.app.inject({ method: 'GET', url, headers: { range: 'bytes=-10' } });
    expect(tail.statusCode).toBe(206);
    expect(tail.rawPayload.equals(video.subarray(video.length - 10))).toBe(true);

    const bad = await t.app.inject({ method: 'GET', url, headers: { range: `bytes=${video.length + 10}-` } });
    expect(bad.statusCode).toBe(416);
    expect(bad.headers['content-range']).toBe(`bytes */${video.length}`);

    const head = await t.app.inject({ method: 'HEAD', url });
    expect(head.statusCode).toBe(200);
    expect(Number(head.headers['content-length'])).toBe(video.length);
    expect(head.rawPayload.length).toBe(0);

    const token = url.split('/v1/files/')[1]!.split('?')[0]!;
    const forged = `${token.slice(0, -4)}${token.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA'}`;
    const denied = await t.app.inject({ method: 'GET', url: url.replace(token, forged) });
    expect([401, 403]).toContain(denied.statusCode);
    expect(denied.json().error.messageFa).toBeTruthy();

    const dl = await t.app.inject({ method: 'GET', url: `/v1/assets/${assetId}/download`, headers: user.headers });
    expect(dl.statusCode).toBe(200);
    const att = await t.app.inject({ method: 'GET', url: pathOf(dl.json().url) });
    expect(att.statusCode).toBe(200);
    expect(String(att.headers['content-disposition'])).toMatch(/attachment/);
  });

  it('lists assets, reports usage and hides other users’ assets', async () => {
    const list = await t.app.inject({ method: 'GET', url: '/v1/assets?kind=video', headers: user.headers });
    expect(list.statusCode).toBe(200);
    expect(list.json().items.map((a: { id: string }) => a.id)).toContain(assetId);

    const usage = await t.app.inject({ method: 'GET', url: '/v1/assets/usage', headers: user.headers });
    expect(usage.json().usedBytes).toBeGreaterThanOrEqual(video.length);
    expect(usage.json().maxUploadSeconds).toBe(180);

    const other = await t.createUser();
    const peek = await t.app.inject({ method: 'GET', url: `/v1/assets/${assetId}`, headers: other.headers });
    expect(peek.statusCode).toBe(404);
    const urls = await t.app.inject({ method: 'POST', url: '/v1/assets/urls', headers: other.headers, payload: { ids: [assetId] } });
    expect(urls.json().assets).toEqual({});
  });

  it('rejects a file whose bytes do not match the declared kind', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
    const res = await t.uploadFile(user, { data: png, filename: 'fake.mp4', mime: 'video/mp4', kind: 'video' });
    expect(res.statusCode).toBe(415);
    expect(res.json().error.messageFa).toBeTruthy();
    const [row] = await t.db.select().from(schema.assets).where(eq(schema.assets.filename, 'fake.mp4'));
    expect(row!.status).toBe('failed');
  });

  it('accepts a decodable image and rejects a truncated one (valid signature, no decodable data)', async () => {
    const { stdout } = await promisify(execFile)(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x7c3aed:s=320x240:d=1', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'],
      { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 },
    );
    const png = stdout as unknown as Buffer;
    const ok = await t.uploadFile(user, { data: png, filename: 'ok.png', mime: 'image/png', kind: 'image' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().asset).toMatchObject({ status: 'ready', width: 320, height: 240 });

    const bad = await t.uploadFile(user, { data: png.subarray(0, 60), filename: 'truncated.png', mime: 'image/png', kind: 'image' });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.code).toBe('MEDIA_UNREADABLE');
    const [row] = await t.db.select().from(schema.assets).where(eq(schema.assets.filename, 'truncated.png'));
    expect(row!.status).toBe('failed');
  });

  it('enforces the Free plan upload length (3 minutes)', async () => {
    const long = await testVideo(181, 64, 112, { fps: 2, toneHz: 0 });
    const res = await t.uploadFile(user, { data: long, filename: 'long.mp4', mime: 'video/mp4', kind: 'video' });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('MEDIA_TOO_LONG');
    expect(res.json().error.messageFa).toMatch(/[۰-۹]/);
  }, 120_000);

  it('rejects declared sizes above the plan limit', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/v1/assets', headers: user.headers, payload: { kind: 'video', filename: 'big.mp4', mime: 'video/mp4', sizeBytes: 301 * 1024 * 1024 } });
    expect(res.statusCode).toBe(413);
  });

  it('the signed upload URL stops working once /complete claimed the asset', async () => {
    const init = await t.app.inject({ method: 'POST', url: '/v1/assets', headers: user.headers, payload: { kind: 'video', filename: 'swap.mp4', mime: 'video/mp4', sizeBytes: video.length } });
    const { asset, upload } = init.json() as { asset: { id: string }; upload: { url: string; expiresAt: string } };
    // Short-lived capability (minutes, not the generic 1 h signed-URL TTL).
    expect(new Date(upload.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(900_000 + 5_000);
    const mp = multipartBody({ filename: 'swap.mp4', mime: 'video/mp4', data: video });
    expect((await t.app.inject({ method: 'POST', url: pathOf(upload.url), headers: { 'content-type': mp.contentType }, payload: mp.body })).statusCode).toBe(201);
    const done = await t.app.inject({ method: 'POST', url: `/v1/assets/${asset.id}/complete`, headers: user.headers });
    expect(done.json().asset.status).toBe('ready');

    // Re-using the URL within its TTL (e.g. to swap in an hour-long file after pricing) is refused…
    const other = Buffer.concat([video, video]).subarray(0, video.length);
    other[other.length - 1] = other[other.length - 1]! ^ 0xff;
    const mp2 = multipartBody({ filename: 'swap.mp4', mime: 'video/mp4', data: other });
    const again = await t.app.inject({ method: 'POST', url: pathOf(upload.url), headers: { 'content-type': mp2.contentType }, payload: mp2.body });
    expect(again.statusCode).toBe(403);
    const raw = await t.app.inject({ method: 'PUT', url: pathOf(upload.url), headers: { 'content-type': 'video/mp4' }, payload: other });
    expect(raw.statusCode).toBe(403);
    // …and the validated bytes are untouched, even if the staging object were written anyway.
    const [row] = await t.db.select().from(schema.assets).where(eq(schema.assets.id, asset.id));
    expect((row!.meta as Record<string, unknown>).uploadKey).toBeUndefined();
    const got = await t.app.inject({ method: 'GET', url: pathOf(done.json().asset.url) });
    expect(got.rawPayload.equals(video)).toBe(true);
  }, 30_000);

  it('stores the real length of media whose container header under-declares it', async () => {
    const real = await testVideo(6, 64, 112, { fps: 5 });
    const forged = Buffer.from(real);
    for (const tag of ['mvhd', 'mdhd']) {
      for (let i = forged.indexOf(tag); i >= 0; i = forged.indexOf(tag, i + 4)) {
        const base = i + 8;
        if (forged[i + 4] === 0) forged.writeUInt32BE(forged.readUInt32BE(base + 8), base + 12); // duration = 1 s
        else forged.writeBigUInt64BE(BigInt(forged.readUInt32BE(base + 16)), base + 20);
      }
    }
    const res = await t.uploadFile(user, { data: forged, filename: 'forged.mp4', mime: 'video/mp4', kind: 'video' });
    expect(res.statusCode).toBe(200);
    expect(res.json().asset.durationSec).toBeGreaterThan(5.5);
  }, 60_000);

  it('rejects bytes beyond the declared size and re-checks the storage quota on /complete', async () => {
    const declared = video.length - 100;
    const init = await t.app.inject({ method: 'POST', url: '/v1/assets', headers: user.headers, payload: { kind: 'video', filename: 'over.mp4', mime: 'video/mp4', sizeBytes: declared } });
    const id = init.json().asset.id as string;
    const [row] = await t.db.select().from(schema.assets).where(eq(schema.assets.id, id));
    // S3 presigned PUTs have no upper bound: simulate a body larger than declared landing in the bucket.
    await t.storage.putObject((row!.meta as { uploadKey: string }).uploadKey, video);
    const done = await t.app.inject({ method: 'POST', url: `/v1/assets/${id}/complete`, headers: user.headers });
    expect(done.statusCode).toBe(413);
    expect(await t.storage.exists((row!.meta as { uploadKey: string }).uploadKey)).toBe(false);

    const quotaUser = await t.createUser();
    const init2 = await t.app.inject({ method: 'POST', url: '/v1/assets', headers: quotaUser.headers, payload: { kind: 'video', filename: 'q.mp4', mime: 'video/mp4', sizeBytes: video.length } });
    const id2 = init2.json().asset.id as string;
    const mp = multipartBody({ filename: 'q.mp4', mime: 'video/mp4', data: video });
    expect((await t.app.inject({ method: 'POST', url: pathOf(init2.json().upload.url), headers: { 'content-type': mp.contentType }, payload: mp.body })).statusCode).toBe(201);
    // Meanwhile (parallel inits) the account filled up.
    await t.db.insert(schema.assets).values({ ownerType: 'user', userId: quotaUser.id, kind: 'video', status: 'ready', source: 'upload', storageKey: `test/full-${id2}`, filename: 'full.mp4', mime: 'video/mp4', sizeBytes: 2 * 1024 ** 3 - 10 });
    const full = await t.app.inject({ method: 'POST', url: `/v1/assets/${id2}/complete`, headers: quotaUser.headers });
    expect(full.statusCode).toBe(402);
    expect(full.json().error.code).toBe('QUOTA_EXCEEDED');
  }, 30_000);

  it('never leaves an asset stuck in processing (errors reset the claim; stale claims can be retaken)', async () => {
    const init = await t.app.inject({ method: 'POST', url: '/v1/assets', headers: user.headers, payload: { kind: 'video', filename: 'stuck.mp4', mime: 'video/mp4', sizeBytes: video.length } });
    const id = init.json().asset.id as string;
    const mp = multipartBody({ filename: 'stuck.mp4', mime: 'video/mp4', data: video });
    await t.app.inject({ method: 'POST', url: pathOf(init.json().upload.url), headers: { 'content-type': mp.contentType }, payload: mp.body });

    const original = t.storage.copyObject.bind(t.storage);
    t.storage.copyObject = async () => {
      throw new Error('storage unavailable');
    };
    try {
      const failed = await t.app.inject({ method: 'POST', url: `/v1/assets/${id}/complete`, headers: user.headers });
      expect(failed.statusCode).toBe(500);
    } finally {
      t.storage.copyObject = original;
    }
    const [afterError] = await t.db.select().from(schema.assets).where(eq(schema.assets.id, id));
    expect(afterError!.status).toBe('pending');

    // An API crash mid-probe leaves 'processing' behind; after the stale window a retry takes over.
    await t.db.update(schema.assets).set({ status: 'processing' }).where(eq(schema.assets.id, id));
    const busy = await t.app.inject({ method: 'POST', url: `/v1/assets/${id}/complete`, headers: user.headers });
    expect(busy.statusCode).toBe(409);
    await t.db.execute(sql`UPDATE assets SET updated_at = now() - interval '1 hour' WHERE id = ${id}`);
    const retaken = await t.app.inject({ method: 'POST', url: `/v1/assets/${id}/complete`, headers: user.headers });
    expect(retaken.statusCode).toBe(200);
    expect(retaken.json().asset.status).toBe('ready');
  }, 30_000);

  it('accepts a direct authenticated multipart upload', async () => {
    const init = await t.app.inject({ method: 'POST', url: '/v1/assets', headers: user.headers, payload: { kind: 'video', filename: 'direct.mp4', mime: 'video/mp4', sizeBytes: video.length } });
    const id = init.json().asset.id as string;
    const mp = multipartBody({ filename: 'direct.mp4', mime: 'video/mp4', data: video });
    const up = await t.app.inject({ method: 'POST', url: `/v1/assets/${id}/upload`, headers: { ...user.headers, 'content-type': mp.contentType }, payload: mp.body });
    expect(up.statusCode).toBe(200);
    const done = await t.app.inject({ method: 'POST', url: `/v1/assets/${id}/complete`, headers: user.headers });
    expect(done.json().asset.status).toBe('ready');

    const del = await t.app.inject({ method: 'DELETE', url: `/v1/assets/${id}`, headers: user.headers });
    expect(del.statusCode).toBe(200);
    const gone = await t.app.inject({ method: 'GET', url: `/v1/assets/${id}`, headers: user.headers });
    expect(gone.statusCode).toBe(404);
  }, 30_000);
});
