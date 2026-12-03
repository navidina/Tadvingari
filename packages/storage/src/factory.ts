import path from 'node:path';
import type { Env } from '@tadvingari/shared';
import { LocalDiskStorage } from './local';
import { S3Storage } from './s3';
import type { ObjectStorage } from './types';

export type StorageEnv = Pick<
  Env,
  | 'STORAGE_DRIVER'
  | 'STORAGE_LOCAL_DIR'
  | 'S3_ENDPOINT'
  | 'S3_REGION'
  | 'S3_BUCKET'
  | 'S3_ACCESS_KEY_ID'
  | 'S3_SECRET_ACCESS_KEY'
  | 'S3_FORCE_PATH_STYLE'
  | 'S3_PUBLIC_URL'
  | 'PUBLIC_BASE_URL'
  | 'JWT_SECRET'
  | 'SIGNED_URL_TTL_SEC'
>;

/**
 * Build the configured storage driver (`STORAGE_DRIVER=local|s3`).
 * - local: files under `STORAGE_LOCAL_DIR` (resolved against the process cwd), signed URLs served
 *   by the API at `${PUBLIC_BASE_URL}/v1/files/:token` (HMAC with a sub-key of `JWT_SECRET`).
 * - s3: ArvanCloud/MinIO/AWS via `S3_ENDPOINT`, path-style addressing by default, presigned URLs.
 */
export function createStorage(env: StorageEnv): ObjectStorage {
  if (env.STORAGE_DRIVER === 's3') {
    if (!env.S3_BUCKET) throw new Error('S3_BUCKET is required for STORAGE_DRIVER=s3');
    if (Boolean(env.S3_ACCESS_KEY_ID) !== Boolean(env.S3_SECRET_ACCESS_KEY)) {
      throw new Error('S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY must be set together');
    }
    return new S3Storage({
      bucket: env.S3_BUCKET,
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      publicUrl: env.S3_PUBLIC_URL,
      defaultTtlSec: env.SIGNED_URL_TTL_SEC,
    });
  }
  return new LocalDiskStorage({
    rootDir: path.resolve(env.STORAGE_LOCAL_DIR),
    publicBaseUrl: env.PUBLIC_BASE_URL,
    secret: env.JWT_SECRET,
    defaultTtlSec: env.SIGNED_URL_TTL_SEC,
  });
}
