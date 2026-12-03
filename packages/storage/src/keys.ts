/*
 * Object key conventions (stable — other modules build keys with these helpers):
 *   assets/<ownerKey>/<assetId>/original.<ext>
 *   assets/<ownerKey>/<assetId>/thumb.jpg
 *   renders/<ownerKey>/<jobId>.mp4
 *   system/music/<slug>.<ext>
 * ownerKey = 'u-<userId>' | 't-<teamId>'
 */

export function ownerKey(owner: { userId?: string | null; teamId?: string | null }): string {
  if (owner.teamId) return `t-${owner.teamId}`;
  if (owner.userId) return `u-${owner.userId}`;
  return 'system';
}

function extOf(filename: string, fallback: string): string {
  const m = /\.([a-z0-9]{1,8})$/i.exec(filename);
  return (m?.[1] ?? fallback).toLowerCase();
}

export function assetOriginalKey(owner: string, assetId: string, filename: string): string {
  return `assets/${owner}/${assetId}/original.${extOf(filename, 'bin')}`;
}

/**
 * Signed-upload staging key of an asset (one per upload attempt). /complete copies the bytes to
 * `assetOriginalKey` before validating them, so the staging URL can never replace a ready asset.
 */
export function assetUploadKey(owner: string, assetId: string, nonce: string): string {
  return `uploads/${owner}/${assetId}/${nonce}`;
}

export function assetThumbnailKey(owner: string, assetId: string): string {
  return `assets/${owner}/${assetId}/thumb.jpg`;
}

export function renderOutputKey(owner: string, jobId: string): string {
  return `renders/${owner}/${jobId}.mp4`;
}

export function systemMusicKey(slug: string, ext = 'mp3'): string {
  return `system/music/${slug}.${ext}`;
}

/** Reject keys that could escape a local root or confuse S3 (`..`, leading `/`, backslashes). */
export function isSafeKey(key: string): boolean {
  return (
    key.length > 0 &&
    key.length <= 1024 &&
    !key.startsWith('/') &&
    !key.includes('\\') &&
    !key.split('/').some((part) => part === '' || part === '.' || part === '..')
  );
}
