import type { Readable } from 'node:stream';

export type StorageDriver = 'local' | 's3';

export type ObjectBody = Buffer | Uint8Array | string | Readable;

export interface PutObjectOptions {
  contentType?: string;
  cacheControl?: string;
  /** Suggested download filename (Content-Disposition). */
  filename?: string;
  metadata?: Record<string, string>;
}

export interface PutObjectResult {
  key: string;
  sizeBytes: number;
  etag?: string;
}

export interface ObjectStat {
  key: string;
  sizeBytes: number;
  contentType?: string;
  lastModified?: Date;
}

export interface SignedUploadOptions {
  contentType: string;
  expiresInSec?: number;
  /** Upper bound enforced by the upload endpoint/policy. */
  maxBytes?: number;
  /**
   * Exact body size (the size the client declared). S3 signs it, so the presigned PUT refuses any
   * other Content-Length (presigned PUTs cannot express an upper bound); the local driver enforces
   * `maxBytes` instead.
   */
  contentLength?: number;
}

export interface SignedUpload {
  /** S3: presigned PUT of the raw bytes. Local driver: POST multipart (field `fileField`) to `PUBLIC_BASE_URL/v1/files/:token`. */
  method: 'PUT' | 'POST';
  url: string;
  headers: Record<string, string>;
  /** Multipart field for the file when method is POST. */
  fileField?: string;
  expiresAt: Date;
}

export interface SignedDownloadOptions {
  expiresInSec?: number;
  /** Force download with this filename. */
  filename?: string;
}

/** S3-compatible object storage abstraction (ArvanCloud/MinIO in prod, local disk in dev/tests). */
export interface ObjectStorage {
  readonly driver: StorageDriver;
  putObject(key: string, body: ObjectBody, opts?: PutObjectOptions): Promise<PutObjectResult>;
  getObjectStream(key: string): Promise<Readable>;
  /** Download an object to a local file (worker convenience). Returns `destPath`. */
  downloadToFile(key: string, destPath: string): Promise<string>;
  getSignedUploadUrl(key: string, opts: SignedUploadOptions): Promise<SignedUpload>;
  getSignedDownloadUrl(key: string, opts?: SignedDownloadOptions): Promise<string>;
  deleteObject(key: string): Promise<void>;
  /**
   * Copy an object to another key (server-side on S3, a file copy on disk). Used to move a
   * validated upload out of its signed staging key, so later writes through a still-valid upload
   * URL can never replace bytes that were already sniffed and probed.
   */
  copyObject(srcKey: string, destKey: string, opts?: PutObjectOptions): Promise<PutObjectResult>;
  exists(key: string): Promise<boolean>;
  stat(key: string): Promise<ObjectStat | null>;
  /** Local driver only: absolute path of the object on disk (lets the renderer symlink media). */
  localPath?(key: string): string;
}
