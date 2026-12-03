import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StorageError } from './errors';
import { isSafeKey } from './keys';
import { contentDisposition, type ByteRange } from './signing';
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
 * S3-compatible driver (ArvanCloud Object Storage, MinIO, AWS). Small bodies use a single
 * PutObject; streams go through lib-storage's multipart `Upload` (8 MB parts) so large renders
 * never sit in memory. Browsers upload directly with presigned PUT URLs and stream media with
 * presigned GET URLs (Range is handled by S3 itself).
 *
 * Checksums are only sent when an operation requires them: ArvanCloud and older MinIO releases
 * reject the CRC32 headers / aws-chunked encoding newer SDKs add by default.
 */

export interface S3StorageOptions {
  bucket: string;
  endpoint?: string;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  /** Public (CDN) base URL for objects in a public-read bucket/prefix. */
  publicUrl?: string;
  defaultTtlSec?: number;
  /** Inject a pre-built client (tests, custom middleware). */
  client?: S3Client;
  /** Multipart part size for stream uploads. Default 8 MiB (S3 minimum is 5 MiB). */
  partSizeBytes?: number;
}

export class S3Storage implements ObjectStorage {
  readonly driver = 's3' as const;
  readonly bucket: string;
  readonly client: S3Client;
  private readonly ttl: number;
  private readonly publicBase?: string;
  private readonly partSize: number;

  constructor(opts: S3StorageOptions) {
    this.bucket = opts.bucket;
    this.ttl = opts.defaultTtlSec ?? 3600;
    this.publicBase = opts.publicUrl?.replace(/\/+$/, '');
    this.partSize = Math.max(5 * 1024 * 1024, opts.partSizeBytes ?? 8 * 1024 * 1024);
    if (opts.client) {
      this.client = opts.client;
    } else {
      const config: S3ClientConfig = {
        region: opts.region || 'default',
        forcePathStyle: opts.forcePathStyle ?? true,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        ...(opts.endpoint ? { endpoint: opts.endpoint } : {}),
        ...(opts.accessKeyId && opts.secretAccessKey ? { credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey } } : {}),
      };
      this.client = new S3Client(config);
    }
  }

  private check(key: string): void {
    if (!isSafeKey(key)) throw new StorageError('bad_request', `unsafe storage key: ${key}`);
  }

  async putObject(key: string, body: ObjectBody, opts: PutObjectOptions = {}): Promise<PutObjectResult> {
    this.check(key);
    const common = {
      Bucket: this.bucket,
      Key: key,
      ...(opts.contentType ? { ContentType: opts.contentType } : {}),
      ...(opts.cacheControl ? { CacheControl: opts.cacheControl } : {}),
      ...(opts.filename ? { ContentDisposition: contentDisposition(opts.filename, 'inline') } : {}),
      ...(opts.metadata ? { Metadata: opts.metadata } : {}),
    };
    try {
      if (typeof body === 'string' || body instanceof Uint8Array) {
        const buf = Buffer.from(body as Uint8Array);
        const res = await this.client.send(new PutObjectCommand({ ...common, Body: buf, ContentLength: buf.length }));
        return { key, sizeBytes: buf.length, ...(res.ETag ? { etag: res.ETag } : {}) };
      }
      let size = 0;
      const counter = new PassThrough();
      counter.on('data', (c: Buffer) => {
        size += c.length;
      });
      const upload = new Upload({ client: this.client, params: { ...common, Body: body.pipe(counter) }, partSize: this.partSize, queueSize: 4, leavePartsOnError: false });
      body.on('error', (err) => counter.destroy(err));
      const res = await upload.done();
      return { key, sizeBytes: size, ...(res.ETag ? { etag: res.ETag } : {}) };
    } catch (err) {
      throw mapError(err, key);
    }
  }

  async getObjectStream(key: string, range?: ByteRange): Promise<Readable> {
    this.check(key);
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}) }));
      const b = res.Body;
      if (!b) throw new StorageError('unavailable', `empty body for ${key}`);
      if (b instanceof Readable) return b;
      // web stream / blob shapes (non-node runtimes)
      const web = (b as { transformToWebStream?: () => ReadableStream }).transformToWebStream?.();
      if (web) return Readable.fromWeb(web as import('node:stream/web').ReadableStream);
      return Readable.from([Buffer.from(await (b as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray())]);
    } catch (err) {
      throw mapError(err, key);
    }
  }

  async downloadToFile(key: string, destPath: string): Promise<string> {
    const stream = await this.getObjectStream(key);
    await mkdir(path.dirname(destPath), { recursive: true });
    const tmp = `${destPath}.${randomBytes(6).toString('hex')}.part`;
    try {
      await pipeline(stream, createWriteStream(tmp));
      await rename(tmp, destPath);
    } catch (err) {
      await rm(tmp, { force: true });
      throw mapError(err, key);
    }
    return destPath;
  }

  async getSignedUploadUrl(key: string, opts: SignedUploadOptions): Promise<SignedUpload> {
    this.check(key);
    const expiresIn = Math.max(1, Math.floor(opts.expiresInSec ?? this.ttl));
    const exact = opts.contentLength !== undefined && Number.isInteger(opts.contentLength) && opts.contentLength > 0 ? opts.contentLength : undefined;
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: opts.contentType, ...(exact !== undefined ? { ContentLength: exact } : {}) }),
      {
        expiresIn,
        // content-type (and the declared size) must be sent exactly as signed: a presigned PUT
        // cannot carry an upper bound, so the exact declared length is what bounds the body.
        signableHeaders: new Set(exact !== undefined ? ['content-type', 'content-length'] : ['content-type']),
      },
    );
    return {
      method: 'PUT',
      url,
      headers: { 'content-type': opts.contentType, ...(exact !== undefined ? { 'content-length': String(exact) } : {}) },
      expiresAt: new Date(Date.now() + expiresIn * 1000),
    };
  }

  async getSignedDownloadUrl(key: string, opts: SignedDownloadOptions = {}): Promise<string> {
    this.check(key);
    const expiresIn = Math.max(1, Math.floor(opts.expiresInSec ?? this.ttl));
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key, ...(opts.filename ? { ResponseContentDisposition: contentDisposition(opts.filename) } : {}) }),
      { expiresIn },
    );
  }

  /** Unsigned public/CDN URL (only meaningful for public-read objects); undefined without S3_PUBLIC_URL. */
  publicUrl(key: string): string | undefined {
    this.check(key);
    return this.publicBase ? `${this.publicBase}/${key.split('/').map(encodeURIComponent).join('/')}` : undefined;
  }

  async deleteObject(key: string): Promise<void> {
    this.check(key);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (err) {
      const mapped = mapError(err, key);
      if (mapped.code !== 'not_found') throw mapped;
    }
  }

  async copyObject(srcKey: string, destKey: string, opts: PutObjectOptions = {}): Promise<PutObjectResult> {
    this.check(srcKey);
    this.check(destKey);
    const replace = opts.contentType || opts.cacheControl || opts.filename || opts.metadata;
    try {
      const res = await this.client.send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          Key: destKey,
          CopySource: `${this.bucket}/${srcKey.split('/').map(encodeURIComponent).join('/')}`,
          ...(replace
            ? {
                MetadataDirective: 'REPLACE' as const,
                ...(opts.contentType ? { ContentType: opts.contentType } : {}),
                ...(opts.cacheControl ? { CacheControl: opts.cacheControl } : {}),
                ...(opts.filename ? { ContentDisposition: contentDisposition(opts.filename, 'inline') } : {}),
                ...(opts.metadata ? { Metadata: opts.metadata } : {}),
              }
            : {}),
        }),
      );
      const st = await this.stat(destKey);
      const etag = res.CopyObjectResult?.ETag;
      return { key: destKey, sizeBytes: st?.sizeBytes ?? 0, ...(etag ? { etag } : {}) };
    } catch (err) {
      throw mapError(err, srcKey);
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.stat(key)) !== null;
  }

  async stat(key: string): Promise<ObjectStat | null> {
    this.check(key);
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return {
        key,
        sizeBytes: res.ContentLength ?? 0,
        ...(res.ContentType ? { contentType: res.ContentType } : {}),
        ...(res.LastModified ? { lastModified: res.LastModified } : {}),
      };
    } catch (err) {
      const mapped = mapError(err, key);
      if (mapped.code === 'not_found') return null;
      throw mapped;
    }
  }
}

function mapError(err: unknown, key: string): StorageError {
  if (err instanceof StorageError) return err;
  const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  const name = (err as { name?: string }).name ?? '';
  if (status === 404 || name === 'NoSuchKey' || name === 'NotFound') return new StorageError('not_found', `object not found: ${key}`, { cause: err });
  if (status === 403 || name === 'AccessDenied') return new StorageError('forbidden', `access denied for ${key}`, { cause: err });
  if (status === 413 || name === 'EntityTooLarge') return new StorageError('too_large', `object too large: ${key}`, { cause: err });
  if (status === 416 || name === 'InvalidRange') return new StorageError('range_not_satisfiable', `invalid range for ${key}`, { cause: err });
  if (err instanceof S3ServiceException && status && status < 500) return new StorageError('bad_request', `${name}: ${err.message}`, { cause: err });
  return new StorageError('unavailable', `storage error for ${key}: ${(err as Error)?.message ?? String(err)}`, { cause: err });
}
