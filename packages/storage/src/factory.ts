import type { Env } from '@tadvingari/shared';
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

/** Build the configured storage driver (`STORAGE_DRIVER=local|s3`). */
export function createStorage(env: StorageEnv): ObjectStorage {
  void env;
  throw new Error('not implemented');
}
