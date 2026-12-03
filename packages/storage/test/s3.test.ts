import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { S3Storage, StorageError } from '../src/index';

/**
 * Minimal path-style S3 emulator: PUT/GET(Range)/HEAD/DELETE objects plus presigned-URL shape
 * recording. Enough to exercise the driver's wire behaviour without MinIO.
 */
interface Obj {
  data: Buffer;
  headers: Record<string, string>;
}
const objects = new Map<string, Obj>();
const log: { method: string; url: string; headers: IncomingMessage['headers'] }[] = [];
let server: Server;
let endpoint: string;
let tmp: string;

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

function xmlError(res: ServerResponse, status: number, code: string) {
  res.writeHead(status, { 'content-type': 'application/xml' });
  res.end(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${code}</Message></Error>`);
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  log.push({ method: req.method!, url: req.url!, headers: req.headers });
  const url = new URL(req.url!, 'http://x');
  const [, bucket, ...rest] = url.pathname.split('/');
  const key = decodeURIComponent(rest.join('/'));
  if (bucket !== 'media') return xmlError(res, 404, 'NoSuchBucket');
  if (!req.headers.authorization && !url.searchParams.has('X-Amz-Signature')) return xmlError(res, 403, 'AccessDenied');
  const id = `${bucket}/${key}`;
  if (req.method === 'PUT' && req.headers['x-amz-copy-source']) {
    const src = decodeURIComponent(String(req.headers['x-amz-copy-source']).replace(/^\//, ''));
    const from = objects.get(src);
    if (!from) return xmlError(res, 404, 'NoSuchKey');
    const headers = { ...from.headers };
    if (req.headers['x-amz-metadata-directive'] === 'REPLACE' && req.headers['content-type']) headers['content-type'] = String(req.headers['content-type']);
    objects.set(id, { data: Buffer.from(from.data), headers });
    res.writeHead(200, { 'content-type': 'application/xml' });
    return res.end(`<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>${from.headers.etag}</ETag><LastModified>${new Date().toISOString()}</LastModified></CopyObjectResult>`);
  }
  if (req.method === 'PUT') {
    const data = await body(req);
    const etag = `"${createHash('md5').update(data).digest('hex')}"`;
    const headers: Record<string, string> = { etag, 'last-modified': new Date().toUTCString() };
    for (const h of ['content-type', 'cache-control', 'content-disposition']) if (req.headers[h]) headers[h] = String(req.headers[h]);
    for (const [h, v] of Object.entries(req.headers)) if (h.startsWith('x-amz-meta-')) headers[h] = String(v);
    objects.set(id, { data, headers });
    res.writeHead(200, { etag });
    return res.end();
  }
  const obj = objects.get(id);
  if (req.method === 'DELETE') {
    objects.delete(id);
    res.writeHead(204);
    return res.end();
  }
  if (!obj) {
    if (req.method === 'HEAD') {
      res.writeHead(404);
      return res.end();
    }
    return xmlError(res, 404, 'NoSuchKey');
  }
  let data = obj.data;
  let status = 200;
  const headers: Record<string, string> = { ...obj.headers, 'accept-ranges': 'bytes' };
  const range = /^bytes=(\d+)-(\d+)$/.exec(String(req.headers.range ?? ''));
  if (range) {
    const [s, e] = [Number(range[1]), Math.min(Number(range[2]), data.length - 1)];
    data = data.subarray(s, e + 1);
    headers['content-range'] = `bytes ${s}-${e}/${obj.data.length}`;
    status = 206;
  }
  const disposition = url.searchParams.get('response-content-disposition');
  if (disposition) headers['content-disposition'] = disposition;
  headers['content-length'] = String(data.length);
  res.writeHead(status, headers);
  res.end(req.method === 'HEAD' ? undefined : data);
}

beforeAll(async () => {
  server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      res.statusCode = 500;
      res.end(String(err));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  tmp = await mkdtemp(path.join(tmpdir(), 'tadv-s3-'));
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  await rm(tmp, { recursive: true, force: true });
});

const make = (extra: Partial<ConstructorParameters<typeof S3Storage>[0]> = {}) =>
  new S3Storage({ bucket: 'media', endpoint, region: 'ir-thr-at1', accessKeyId: 'AKIDTEST', secretAccessKey: 'secret', forcePathStyle: true, defaultTtlSec: 900, ...extra });

async function readAll(s: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of s) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

describe('S3Storage against a fake S3 endpoint', () => {
  let s3: S3Storage;
  beforeAll(() => {
    s3 = make({ publicUrl: 'https://cdn.example.ir/media/' });
  });

  it('puts buffers with metadata (path-style, signed, no flexible checksums)', async () => {
    log.length = 0;
    const res = await s3.putObject('assets/u-1/a1/original.txt', 'سلام', { contentType: 'text/plain', cacheControl: 'max-age=60', filename: 'متن.txt', metadata: { owner: 'u-1' } });
    expect(res).toMatchObject({ key: 'assets/u-1/a1/original.txt', sizeBytes: Buffer.byteLength('سلام'), etag: expect.stringMatching(/^"[0-9a-f]{32}"$/) });
    const req = log.find((l) => l.method === 'PUT')!;
    expect(new URL(req.url, 'http://x').pathname).toBe('/media/assets/u-1/a1/original.txt');
    expect(req.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDTEST\/\d{8}\/ir-thr-at1\/s3\/aws4_request/);
    expect(req.headers['x-amz-checksum-crc32']).toBeUndefined();
    expect(req.headers['content-encoding']).toBeUndefined();
    const stored = objects.get('media/assets/u-1/a1/original.txt')!;
    expect(stored.data.toString()).toBe('سلام');
    expect(stored.headers).toMatchObject({ 'content-type': 'text/plain', 'cache-control': 'max-age=60', 'x-amz-meta-owner': 'u-1' });
    expect(stored.headers['content-disposition']).toMatch(/^inline;/);
  });

  it('uploads streams (lib-storage) and counts bytes', async () => {
    const res = await s3.putObject('renders/u-1/j1.mp4', Readable.from([Buffer.alloc(3000, 1), Buffer.alloc(2000, 2)]), { contentType: 'video/mp4' });
    expect(res.sizeBytes).toBe(5000);
    expect(objects.get('media/renders/u-1/j1.mp4')!.data.length).toBe(5000);
  });

  it('reads, ranges, stats, downloads and deletes', async () => {
    expect((await readAll(await s3.getObjectStream('assets/u-1/a1/original.txt'))).toString()).toBe('سلام');
    expect([...new Set(await readAll(await s3.getObjectStream('renders/u-1/j1.mp4', { start: 2999, end: 3000 })))]).toEqual([1, 2]);
    expect(await s3.stat('renders/u-1/j1.mp4')).toMatchObject({ key: 'renders/u-1/j1.mp4', sizeBytes: 5000, contentType: 'video/mp4', lastModified: expect.any(Date) });
    expect(await s3.stat('missing/x')).toBeNull();
    expect(await s3.exists('renders/u-1/j1.mp4')).toBe(true);
    const out = await s3.downloadToFile('renders/u-1/j1.mp4', path.join(tmp, 'a/b/out.mp4'));
    expect((await readFile(out)).length).toBe(5000);
    await expect(s3.getObjectStream('missing/x')).rejects.toMatchObject({ code: 'not_found', statusCode: 404 });
    await expect(s3.downloadToFile('missing/x', path.join(tmp, 'm.bin'))).rejects.toBeInstanceOf(StorageError);
    await s3.deleteObject('renders/u-1/j1.mp4');
    expect(await s3.exists('renders/u-1/j1.mp4')).toBe(false);
    await expect(s3.putObject('../x', 'y')).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('presigns PUT and GET URLs that the endpoint accepts', async () => {
    const up = await s3.getSignedUploadUrl('assets/u-2/a2/original.mp4', { contentType: 'video/mp4', expiresInSec: 300 });
    expect(up.method).toBe('PUT');
    expect(up.headers).toEqual({ 'content-type': 'video/mp4' });
    const u = new URL(up.url);
    expect(u.origin).toBe(endpoint);
    expect(u.pathname).toBe('/media/assets/u-2/a2/original.mp4');
    expect(u.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toContain('content-type');
    expect(u.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    const put = await fetch(up.url, { method: 'PUT', headers: up.headers, body: Buffer.from('VIDEO') });
    expect(put.status).toBe(200);
    expect(objects.get('media/assets/u-2/a2/original.mp4')!.data.toString()).toBe('VIDEO');

    const dl = await s3.getSignedDownloadUrl('assets/u-2/a2/original.mp4', { filename: 'ویدیو.mp4' });
    const d = new URL(dl);
    expect(d.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(d.searchParams.get('response-content-disposition')).toMatch(/^attachment;/);
    const got = await fetch(dl, { headers: { range: 'bytes=0-1' } });
    expect(got.status).toBe(206);
    expect(await got.text()).toBe('VI');
    expect(got.headers.get('content-disposition')).toMatch(/filename\*=UTF-8''/);
  });

  it('signs the declared size into upload URLs and copies objects server-side', async () => {
    const up = await s3.getSignedUploadUrl('uploads/u-3/a3/n1', { contentType: 'video/mp4', expiresInSec: 600, contentLength: 5 });
    expect(new URL(up.url).searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect(up.headers).toEqual({ 'content-type': 'video/mp4', 'content-length': '5' });
    const put = await fetch(up.url, { method: 'PUT', headers: { 'content-type': 'video/mp4' }, body: Buffer.from('VIDEO') });
    expect(put.status).toBe(200);
    const copied = await s3.copyObject('uploads/u-3/a3/n1', 'assets/u-3/a3/original.mp4', { contentType: 'video/mp4' });
    expect(copied).toMatchObject({ key: 'assets/u-3/a3/original.mp4', sizeBytes: 5 });
    expect(objects.get('media/assets/u-3/a3/original.mp4')!.data.toString()).toBe('VIDEO');
    // A later write to the staging key does not touch the copy.
    await s3.putObject('uploads/u-3/a3/n1', 'EVIL!!');
    expect(objects.get('media/assets/u-3/a3/original.mp4')!.data.toString()).toBe('VIDEO');
    await expect(s3.copyObject('uploads/missing', 'assets/x')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('builds public CDN URLs only when configured', () => {
    expect(s3.publicUrl('system/music/آرام.mp3')).toBe(`https://cdn.example.ir/media/system/music/${encodeURIComponent('آرام.mp3')}`);
    expect(make().publicUrl('a/b')).toBeUndefined();
  });

  it('maps access errors', async () => {
    const wrongBucket = new S3Storage({ bucket: 'other', endpoint, accessKeyId: 'a', secretAccessKey: 'b' });
    await expect(wrongBucket.getObjectStream('a/b')).rejects.toMatchObject({ code: 'not_found' });
    const unreachable = new S3Storage({ bucket: 'media', endpoint: 'http://127.0.0.1:1', accessKeyId: 'a', secretAccessKey: 'b' });
    await expect(unreachable.stat('a/b')).rejects.toMatchObject({ code: 'unavailable', statusCode: 503 });
  });
});
