import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, schema } from '@tadvingari/db';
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
