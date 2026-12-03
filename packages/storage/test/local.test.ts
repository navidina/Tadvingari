import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '@tadvingari/shared';
import {
  LocalDiskStorage,
  StorageError,
  contentDisposition,
  createStorage,
  isLocalDiskStorage,
  parseRangeHeader,
  signToken,
  verifySignedToken,
} from '../src/index';

const SECRET = 'test-secret-0123456789-0123456789-abcdef';
let root: string;
let now = Date.UTC(2026, 11, 3, 10, 0, 0);
let storage: LocalDiskStorage;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'tadv-local-'));
  storage = new LocalDiskStorage({ rootDir: root, publicBaseUrl: 'https://api.example.ir/', secret: SECRET, defaultTtlSec: 600, now: () => now });
});
afterAll(async () => rm(root, { recursive: true, force: true }));

async function readAll(s: Readable | null): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of s!) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

function tokenOf(url: string): string {
  const m = /^https:\/\/api\.example\.ir\/v1\/files\/([^/?#]+)$/.exec(url);
  expect(m, url).not.toBeNull();
  return m![1]!;
}

describe('signed tokens', () => {
  it('round-trips and rejects tampering, wrong op and expiry', () => {
    const t = signToken({ k: 'assets/u-1/a/original.mp4', e: 2_000_000_000, o: 'get', fn: 'ویدیو.mp4' }, SECRET);
    expect(verifySignedToken(t, SECRET, { now: 0 })).toMatchObject({ k: 'assets/u-1/a/original.mp4', o: 'get', fn: 'ویدیو.mp4' });
    expect(() => verifySignedToken(t, SECRET, { op: 'put', now: 0 })).toThrow(/not valid for put/);
    expect(() => verifySignedToken(t, `${SECRET}x`, { now: 0 })).toThrow(/signature/);
    const [body, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ k: 'assets/u-2/b/original.mp4', e: 2_000_000_000, o: 'get' })).toString('base64url');
    expect(() => verifySignedToken(`${forged}.${sig}`, SECRET, { now: 0 })).toThrow(StorageError);
    expect(() => verifySignedToken(`${body}`, SECRET)).toThrow(/malformed/);
    expect(() => verifySignedToken(`${body}.${sig}.x`, SECRET)).toThrow(/malformed/);
    const err = (() => {
      try {
        verifySignedToken(t, SECRET, { now: 2_000_000_001_000 });
      } catch (e) {
        return e as StorageError;
      }
    })();
    expect(err).toMatchObject({ code: 'expired', statusCode: 403 });
    expect(err!.messageFa).toMatch(/اعتبار لینک/);
    expect(() => signToken({ k: '../etc/passwd', e: 1, o: 'get' }, SECRET)).toThrow(/unsafe/);
  });

  it('parses Range headers', () => {
    expect(parseRangeHeader(undefined, 100)).toBeNull();
    expect(parseRangeHeader('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRangeHeader('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRangeHeader('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRangeHeader('bytes=-500', 100)).toEqual({ start: 0, end: 99 });
    expect(parseRangeHeader('bytes=50-5000', 100)).toEqual({ start: 50, end: 99 });
    expect(parseRangeHeader('bytes=0-1,5-6', 100)).toBeNull();
    expect(parseRangeHeader('items=0-1', 100)).toBeNull();
    expect(() => parseRangeHeader('bytes=100-', 100)).toThrow(StorageError);
    expect(() => parseRangeHeader('bytes=5-1', 100)).toThrow(StorageError);
    expect(() => parseRangeHeader('bytes=-0', 100)).toThrow(StorageError);
    expect(() => parseRangeHeader('bytes=x-y', 100)).toThrow(StorageError);
  });

  it('builds Content-Disposition for Persian filenames', () => {
    const v = contentDisposition('ویدیوی "نهایی".mp4');
    expect(v).toMatch(/^attachment; filename="[\x20-\x7e]+"; filename\*=UTF-8''/);
    expect(decodeURIComponent(v.split("UTF-8''")[1]!)).toBe('ویدیوی _نهایی_.mp4');
  });
});

describe('LocalDiskStorage', () => {
  it('stores buffers, strings and streams atomically with metadata', async () => {
    const r1 = await storage.putObject('assets/u-1/a1/original.txt', 'سلام دنیا', { contentType: 'text/plain; charset=utf-8', filename: 'متن.txt' });
    expect(r1.sizeBytes).toBe(Buffer.byteLength('سلام دنیا'));
    expect(r1.etag).toMatch(/^"[0-9a-f]{32}"$/);
    const r2 = await storage.putObject('renders/u-1/j1.mp4', Readable.from([Buffer.alloc(1000, 1), Buffer.alloc(500, 2)]), { contentType: 'video/mp4' });
    expect(r2.sizeBytes).toBe(1500);
    await storage.putObject('system/music/calm.mp3', new Uint8Array([1, 2, 3]));

    expect(await storage.stat('renders/u-1/j1.mp4')).toMatchObject({ key: 'renders/u-1/j1.mp4', sizeBytes: 1500, contentType: 'video/mp4', lastModified: expect.any(Date) });
    expect(await storage.exists('system/music/calm.mp3')).toBe(true);
    expect(await storage.stat('nope/x')).toBeNull();
    expect(await storage.stat('renders/u-1')).toBeNull(); // a directory is not an object
    expect((await readAll(await storage.getObjectStream('assets/u-1/a1/original.txt'))).toString()).toBe('سلام دنیا');
    expect([...(await readAll(await storage.getObjectStream('renders/u-1/j1.mp4', { start: 998, end: 1001 })))]).toEqual([1, 1, 2, 2]);
    expect(storage.localPath('renders/u-1/j1.mp4')).toBe(path.join(root, 'renders/u-1/j1.mp4'));
    // no temp files left behind
    expect((await readdir(path.join(root, 'renders/u-1'))).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('downloads to file, deletes, and rejects unsafe keys', async () => {
    const out = path.join(root, '..', `${path.basename(root)}-dl`, 'nested/copy.txt');
    await storage.downloadToFile('assets/u-1/a1/original.txt', out);
    expect(await readFile(out, 'utf8')).toBe('سلام دنیا');
    await rm(path.dirname(path.dirname(out)), { recursive: true, force: true });

    await storage.putObject('tmp/x.bin', 'x');
    await storage.deleteObject('tmp/x.bin');
    await storage.deleteObject('tmp/x.bin'); // idempotent
    expect(await storage.exists('tmp/x.bin')).toBe(false);

    for (const bad of ['../escape', '/abs', 'a//b', 'a/./b', 'a\\b', '.meta/x', '']) {
      await expect(storage.putObject(bad, 'x'), bad).rejects.toThrow(/unsafe/);
    }
    await expect(storage.getObjectStream('missing/file')).rejects.toMatchObject({ code: 'not_found', statusCode: 404 });
    await expect(storage.downloadToFile('missing/file', path.join(root, 'z'))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('serves signed downloads with Range, HEAD, filename and expiry', async () => {
    const url = await storage.getSignedDownloadUrl('renders/u-1/j1.mp4');
    const token = tokenOf(url);
    const full = await storage.openSignedDownload(token);
    expect(full.status).toBe(200);
    expect(full.headers).toMatchObject({ 'content-type': 'video/mp4', 'content-length': '1500', 'accept-ranges': 'bytes', etag: expect.stringMatching(/^"/) });
    expect((await readAll(full.body)).length).toBe(1500);

    const part = await storage.openSignedDownload(token, { range: 'bytes=1000-1499' });
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 1000-1499/1500');
    expect(part.headers['content-length']).toBe('500');
    expect([...new Set(await readAll(part.body))]).toEqual([2]);

    const head = await storage.openSignedDownload(token, { head: true });
    expect(head.body).toBeNull();

    const bad = await storage.openSignedDownload(token, { range: 'bytes=2000-' }).catch((e: unknown) => e as StorageError);
    expect(bad).toMatchObject({ code: 'range_not_satisfiable', statusCode: 416, headers: { 'content-range': 'bytes */1500' } });

    const named = tokenOf(await storage.getSignedDownloadUrl('assets/u-1/a1/original.txt', { filename: 'خروجی.txt', expiresInSec: 60 }));
    const res = await storage.openSignedDownload(named);
    expect(res.headers['content-disposition']).toMatch(/^attachment;.*filename\*=UTF-8''/);
    res.body?.destroy();
    // stored filename is served inline when the URL does not force a download
    const inline = await storage.openSignedDownload(tokenOf(await storage.getSignedDownloadUrl('assets/u-1/a1/original.txt')));
    expect(inline.headers['content-disposition']).toMatch(/^inline;/);
    inline.body?.destroy();

    now += 61_000;
    await expect(storage.openSignedDownload(named)).rejects.toMatchObject({ code: 'expired' });
    await expect(storage.openSignedDownload(token)).resolves.toMatchObject({ status: 200 });
    now -= 61_000;

    // upload token cannot be used to download
    const up = await storage.getSignedUploadUrl('renders/u-1/j1.mp4', { contentType: 'video/mp4' });
    await expect(storage.openSignedDownload(tokenOf(up.url))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(storage.openSignedDownload(tokenOf(await storage.getSignedDownloadUrl('gone/x.mp4')))).rejects.toMatchObject({ code: 'not_found' });
  });

  it('accepts signed uploads enforcing content type and size', async () => {
    const up = await storage.getSignedUploadUrl('assets/u-9/a9/original.mp4', { contentType: 'video/mp4', maxBytes: 1000, expiresInSec: 120 });
    expect(up).toMatchObject({ method: 'POST', fileField: 'file', headers: {} });
    expect(up.expiresAt.getTime()).toBe(Math.floor(now / 1000) * 1000 + 120_000);
    const token = tokenOf(up.url);

    await expect(storage.acceptSignedUpload(token, Buffer.alloc(10), { contentType: 'image/png' })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(storage.acceptSignedUpload(token, Readable.from([Buffer.alloc(600), Buffer.alloc(600)]), { contentType: 'video/mp4' })).rejects.toMatchObject({
      code: 'too_large',
      statusCode: 413,
    });
    expect(await storage.exists('assets/u-9/a9/original.mp4')).toBe(false);
    expect((await readdir(path.join(root, 'assets/u-9/a9'))).length).toBe(0); // temp file cleaned up

    const ok = await storage.acceptSignedUpload(token, Readable.from([Buffer.alloc(700, 7)]), { contentType: 'Video/MP4; codecs="avc1"' });
    expect(ok).toMatchObject({ key: 'assets/u-9/a9/original.mp4', sizeBytes: 700 });
    expect(await storage.stat('assets/u-9/a9/original.mp4')).toMatchObject({ contentType: 'video/mp4', sizeBytes: 700 });

    const dl = tokenOf(await storage.getSignedDownloadUrl('assets/u-9/a9/original.mp4'));
    await expect(storage.acceptSignedUpload(dl, 'x')).rejects.toMatchObject({ code: 'forbidden' });
    now += 121_000;
    await expect(storage.acceptSignedUpload(token, 'x')).rejects.toMatchObject({ code: 'expired' });
    now -= 121_000;
  });
});

describe('LocalDiskStorage.copyObject', () => {
  it('copies bytes and metadata; later writes to the source do not touch the copy', async () => {
    await storage.putObject('uploads/u1/a1/n1', 'ORIGINAL', { contentType: 'video/mp4' });
    const r = await storage.copyObject('uploads/u1/a1/n1', 'assets/u1/a1/original.mp4');
    expect(r).toMatchObject({ key: 'assets/u1/a1/original.mp4', sizeBytes: 8 });
    expect((await storage.stat('assets/u1/a1/original.mp4'))!.contentType).toBe('video/mp4');
    await storage.putObject('uploads/u1/a1/n1', 'REPLACED-CONTENT');
    expect(await readFile(storage.localPath('assets/u1/a1/original.mp4'), 'utf8')).toBe('ORIGINAL');
    await expect(storage.copyObject('uploads/missing', 'assets/x')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('createStorage', () => {
  it('builds the local driver from env', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'tadv-env-'));
    const s = createStorage(loadEnv({ STORAGE_LOCAL_DIR: dir, PUBLIC_BASE_URL: 'http://localhost:4000', JWT_SECRET: SECRET }));
    expect(s.driver).toBe('local');
    expect(isLocalDiskStorage(s)).toBe(true);
    await s.putObject('a/b.txt', 'x');
    const url = await s.getSignedDownloadUrl('a/b.txt');
    expect(url).toMatch(/^http:\/\/localhost:4000\/v1\/files\/[\w-]+\.[\w-]+$/);
    const token = url.split('/').at(-1)!;
    expect(verifySignedToken(token, SECRET)).toMatchObject({ k: 'a/b.txt', o: 'get' });
    await rm(dir, { recursive: true, force: true });
  });

  it('builds the S3 driver and validates credentials', () => {
    const base = { JWT_SECRET: SECRET, STORAGE_DRIVER: 's3', S3_ENDPOINT: 'https://s3.ir-thr-at1.arvanstorage.ir', S3_BUCKET: 'media' };
    const s = createStorage(loadEnv({ ...base, S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: 'b' }));
    expect(s.driver).toBe('s3');
    expect(isLocalDiskStorage(s)).toBe(false);
    expect(() => createStorage(loadEnv({ ...base, S3_ACCESS_KEY_ID: 'a' }))).toThrow(/must be set together/);
  });
});
