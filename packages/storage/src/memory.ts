import { Readable } from 'node:stream';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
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
import { isSafeKey } from './keys';

/**
 * In-memory ObjectStorage — a test double for api/worker unit tests (not for production).
 * Signed URLs use the `memory://` scheme and are not fetchable.
 */
export class MemoryStorage implements ObjectStorage {
  readonly driver = 'local' as const;
  readonly objects = new Map<string, { data: Buffer; contentType?: string; lastModified: Date }>();

  async putObject(key: string, body: ObjectBody, opts: PutObjectOptions = {}): Promise<PutObjectResult> {
    assertKey(key);
    const data = await toBuffer(body);
    this.objects.set(key, { data, contentType: opts.contentType, lastModified: new Date() });
    return { key, sizeBytes: data.length };
  }

  async getObjectStream(key: string): Promise<Readable> {
    return Readable.from([this.get(key).data]);
  }

  async downloadToFile(key: string, destPath: string): Promise<string> {
    const obj = this.get(key);
    await mkdir(path.dirname(destPath), { recursive: true });
    await pipeline(Readable.from([obj.data]), createWriteStream(destPath));
    return destPath;
  }

  async getSignedUploadUrl(key: string, opts: SignedUploadOptions): Promise<SignedUpload> {
    assertKey(key);
    return {
      method: 'PUT',
      url: `memory://upload/${encodeURIComponent(key)}`,
      headers: { 'content-type': opts.contentType },
      expiresAt: new Date(Date.now() + (opts.expiresInSec ?? 3600) * 1000),
    };
  }

  async getSignedDownloadUrl(key: string, opts: SignedDownloadOptions = {}): Promise<string> {
    assertKey(key);
    const exp = Date.now() + (opts.expiresInSec ?? 3600) * 1000;
    return `memory://download/${encodeURIComponent(key)}?exp=${exp}`;
  }

  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async copyObject(srcKey: string, destKey: string, opts: PutObjectOptions = {}): Promise<PutObjectResult> {
    assertKey(destKey);
    const src = this.get(srcKey);
    const data = Buffer.from(src.data);
    this.objects.set(destKey, { data, contentType: opts.contentType ?? src.contentType, lastModified: new Date() });
    return { key: destKey, sizeBytes: data.length };
  }

  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }

  async stat(key: string): Promise<ObjectStat | null> {
    const obj = this.objects.get(key);
    return obj ? { key, sizeBytes: obj.data.length, contentType: obj.contentType, lastModified: obj.lastModified } : null;
  }

  private get(key: string) {
    const obj = this.objects.get(key);
    if (!obj) throw Object.assign(new Error(`object not found: ${key}`), { code: 'ENOENT' });
    return obj;
  }
}

function assertKey(key: string): void {
  if (!isSafeKey(key)) throw new Error(`unsafe storage key: ${key}`);
}

async function toBuffer(body: ObjectBody): Promise<Buffer> {
  if (typeof body === 'string') return Buffer.from(body);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  const chunks: Buffer[] = [];
  for await (const chunk of body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

export function createMemoryStorage(): MemoryStorage {
  return new MemoryStorage();
}
