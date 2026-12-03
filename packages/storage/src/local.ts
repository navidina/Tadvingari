import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat as fsStat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { StorageError } from './errors';
import { isSafeKey } from './keys';
import { contentDisposition, parseRangeHeader, signToken, verifySignedToken, type ByteRange } from './signing';
import type {
  ObjectBody,
  ObjectStat,
  ObjectStorage,
  PutObjectOptions,
  PutObjectResult,
  SignedDownloadOptions,
  SignedUpload,
  SignedUploadOptions,
} from './types';

/*
 * Local-disk driver (dev, tests, single-node installs). Objects live at `<rootDir>/<key>`; their
 * metadata (content type, download name, cache control, user metadata, etag) in a JSON sidecar
 * under `<rootDir>/.meta/`. Writes go to a temp file then `rename()` so readers never see partial
 * objects. Signed URLs point at the API (`<PUBLIC_BASE_URL>/v1/files/<token>`), which serves them
 * with `openSignedDownload()` (GET, with HTTP Range for video seeking) and
 * `acceptSignedUpload()` (POST multipart field `file`, or PUT raw body).
 */

const META_DIR = '.meta';

export interface LocalDiskStorageOptions {
  rootDir: string;
  /** Public base URL of the API, e.g. `https://api.tadvingari.ir`. */
  publicBaseUrl: string;
  /** HMAC secret for signed URLs (JWT_SECRET; a purpose-bound sub-key is derived). */
  secret: string;
  /** Default signed URL lifetime. */
  defaultTtlSec?: number;
  /** Route prefix for signed file URLs. Default `/v1/files`. */
  filesPath?: string;
  now?: () => number;
}

interface Sidecar {
  contentType?: string;
  cacheControl?: string;
  filename?: string;
  metadata?: Record<string, string>;
  etag?: string;
}

export interface SignedDownloadResponse {
  status: 200 | 206;
  headers: Record<string, string>;
  /** Null for HEAD requests. */
  body: Readable | null;
}

export interface AcceptUploadOptions {
  /** Content type the client sent (checked against the one the URL was signed for). */
  contentType?: string;
}

export class LocalDiskStorage implements ObjectStorage {
  readonly driver = 'local' as const;
  readonly rootDir: string;
  private readonly baseUrl: string;
  private readonly secret: string;
  private readonly ttl: number;
  private readonly filesPath: string;
  private readonly now: () => number;

  constructor(opts: LocalDiskStorageOptions) {
    if (!opts.secret) throw new Error('LocalDiskStorage requires a signing secret');
    this.rootDir = path.resolve(opts.rootDir);
    this.baseUrl = opts.publicBaseUrl.replace(/\/+$/, '');
    this.secret = opts.secret;
    this.ttl = opts.defaultTtlSec ?? 3600;
    this.filesPath = `/${(opts.filesPath ?? '/v1/files').replace(/^\/+|\/+$/g, '')}`;
    this.now = opts.now ?? Date.now;
  }

  /** Absolute path of an object (no existence check). */
  localPath(key: string): string {
    if (!isSafeKey(key) || key.split('/')[0] === META_DIR) throw new StorageError('bad_request', `unsafe storage key: ${key}`);
    const full = path.resolve(this.rootDir, key);
    if (!full.startsWith(this.rootDir + path.sep)) throw new StorageError('bad_request', `unsafe storage key: ${key}`);
    return full;
  }

  private metaPath(key: string): string {
    return path.join(this.rootDir, META_DIR, `${key}.json`);
  }

  private async readSidecar(key: string): Promise<Sidecar> {
    try {
      return JSON.parse(await readFile(this.metaPath(key), 'utf8')) as Sidecar;
    } catch {
      return {};
    }
  }

  async putObject(key: string, body: ObjectBody, opts: PutObjectOptions = {}): Promise<PutObjectResult> {
    return this.write(key, body, opts);
  }

  private async write(key: string, body: ObjectBody, opts: PutObjectOptions, maxBytes?: number): Promise<PutObjectResult> {
    const dest = this.localPath(key);
    await mkdir(path.dirname(dest), { recursive: true });
    const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.${randomBytes(6).toString('hex')}.tmp`);
    const hash = createHash('md5');
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        if (maxBytes !== undefined && size > maxBytes) return cb(new StorageError('too_large', `upload exceeds ${maxBytes} bytes`));
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    const source = typeof body === 'string' || body instanceof Uint8Array ? Readable.from([Buffer.from(body as Uint8Array)]) : body;
    try {
      await pipeline(source, meter, createWriteStream(tmp));
      const etag = `"${hash.digest('hex')}"`;
      const sidecar: Sidecar = {
        ...(opts.contentType ? { contentType: opts.contentType } : {}),
        ...(opts.cacheControl ? { cacheControl: opts.cacheControl } : {}),
        ...(opts.filename ? { filename: opts.filename } : {}),
        ...(opts.metadata ? { metadata: opts.metadata } : {}),
        etag,
      };
      const metaFile = this.metaPath(key);
      await mkdir(path.dirname(metaFile), { recursive: true });
      await writeFile(metaFile, JSON.stringify(sidecar));
      await rename(tmp, dest);
      return { key, sizeBytes: size, etag };
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
  }

  /** Read an object, optionally a byte range (inclusive end). */
  async getObjectStream(key: string, range?: ByteRange): Promise<Readable> {
    const file = this.localPath(key);
    await this.mustStat(key, file);
    return createReadStream(file, range ? { start: range.start, end: range.end } : {});
  }

  async downloadToFile(key: string, destPath: string): Promise<string> {
    const file = this.localPath(key);
    await this.mustStat(key, file);
    await mkdir(path.dirname(destPath), { recursive: true });
    await copyFile(file, destPath);
    return destPath;
  }

  private signedUrl(token: string): string {
    return `${this.baseUrl}${this.filesPath}/${token}`;
  }

  private expiry(sec: number | undefined): number {
    return Math.floor(this.now() / 1000) + Math.max(1, Math.floor(sec ?? this.ttl));
  }

  async getSignedUploadUrl(key: string, opts: SignedUploadOptions): Promise<SignedUpload> {
    this.localPath(key);
    const e = this.expiry(opts.expiresInSec);
    const token = signToken({ k: key, e, o: 'put', ct: baseMime(opts.contentType), ...(opts.maxBytes ? { mb: opts.maxBytes } : {}) }, this.secret);
    return { method: 'POST', url: this.signedUrl(token), headers: {}, fileField: 'file', expiresAt: new Date(e * 1000) };
  }

  async getSignedDownloadUrl(key: string, opts: SignedDownloadOptions = {}): Promise<string> {
    this.localPath(key);
    const token = signToken({ k: key, e: this.expiry(opts.expiresInSec), o: 'get', ...(opts.filename ? { fn: opts.filename } : {}) }, this.secret);
    return this.signedUrl(token);
  }

  async deleteObject(key: string): Promise<void> {
    const file = this.localPath(key);
    await rm(file, { force: true });
    await rm(this.metaPath(key), { force: true });
  }

  async copyObject(srcKey: string, destKey: string, opts: PutObjectOptions = {}): Promise<PutObjectResult> {
    const src = this.localPath(srcKey);
    await this.mustStat(srcKey, src);
    const side = await this.readSidecar(srcKey);
    return this.write(destKey, createReadStream(src), {
      ...(side.cacheControl ? { cacheControl: side.cacheControl } : {}),
      ...(side.filename ? { filename: side.filename } : {}),
      ...(side.metadata ? { metadata: side.metadata } : {}),
      ...opts,
      ...((opts.contentType ?? side.contentType) ? { contentType: opts.contentType ?? side.contentType } : {}),
    });
  }

  async exists(key: string): Promise<boolean> {
    return (await this.stat(key)) !== null;
  }

  async stat(key: string): Promise<ObjectStat | null> {
    const file = this.localPath(key);
    try {
      const st = await fsStat(file);
      if (!st.isFile()) return null;
      const meta = await this.readSidecar(key);
      return { key, sizeBytes: st.size, ...(meta.contentType ? { contentType: meta.contentType } : {}), lastModified: st.mtime };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' || (err as NodeJS.ErrnoException).code === 'ENOTDIR') return null;
      throw err;
    }
  }

  private async mustStat(key: string, file: string) {
    try {
      const st = await fsStat(file);
      if (!st.isFile()) throw new StorageError('not_found', `object not found: ${key}`);
      return st;
    } catch (err) {
      if (err instanceof StorageError) throw err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') throw new StorageError('not_found', `object not found: ${key}`, { cause: err });
      throw err;
    }
  }

  /** Verify a signed token (throws StorageError forbidden/expired). */
  verifyToken(token: string, op?: 'get' | 'put') {
    return verifySignedToken(token, this.secret, { op, now: this.now() });
  }

  /**
   * Serve `GET|HEAD /v1/files/:token`: verifies the token, honours `Range`, and returns status,
   * headers and a body stream. Throws StorageError (403 forbidden/expired, 404, 416).
   */
  async openSignedDownload(token: string, opts: { range?: string | null; head?: boolean } = {}): Promise<SignedDownloadResponse> {
    const payload = this.verifyToken(token, 'get');
    const file = this.localPath(payload.k);
    const st = await this.mustStat(payload.k, file);
    const meta = await this.readSidecar(payload.k);
    const headers: Record<string, string> = {
      'content-type': meta.contentType ?? 'application/octet-stream',
      'accept-ranges': 'bytes',
      'cache-control': meta.cacheControl ?? 'private, max-age=300',
      'last-modified': st.mtime.toUTCString(),
      'x-content-type-options': 'nosniff',
    };
    if (meta.etag) headers.etag = meta.etag;
    const filename = payload.fn ?? meta.filename;
    if (filename) headers['content-disposition'] = contentDisposition(filename, payload.fn ? 'attachment' : 'inline');
    let range: ByteRange | null;
    try {
      range = parseRangeHeader(opts.range, st.size);
    } catch (err) {
      throw new StorageError('range_not_satisfiable', (err as Error).message, { headers: { 'content-range': `bytes */${st.size}` } });
    }
    if (range) {
      headers['content-range'] = `bytes ${range.start}-${range.end}/${st.size}`;
      headers['content-length'] = String(range.end - range.start + 1);
      return { status: 206, headers, body: opts.head ? null : createReadStream(file, { start: range.start, end: range.end }) };
    }
    headers['content-length'] = String(st.size);
    return { status: 200, headers, body: opts.head ? null : createReadStream(file) };
  }

  /**
   * Accept `POST|PUT /v1/files/:token`: verifies the token (operation, content type) and streams
   * the body to disk, enforcing the signed size limit. Returns the stored object info.
   */
  async acceptSignedUpload(token: string, body: ObjectBody, opts: AcceptUploadOptions = {}): Promise<PutObjectResult> {
    const payload = this.verifyToken(token, 'put');
    if (payload.ct && opts.contentType && baseMime(opts.contentType) !== payload.ct) {
      throw new StorageError('bad_request', `content type ${opts.contentType} does not match signed ${payload.ct}`);
    }
    return this.write(payload.k, body, { contentType: payload.ct ?? opts.contentType }, payload.mb);
  }
}

function baseMime(ct: string): string {
  return ct.split(';')[0]!.trim().toLowerCase();
}

export function isLocalDiskStorage(s: ObjectStorage): s is LocalDiskStorage {
  return s instanceof LocalDiskStorage;
}
