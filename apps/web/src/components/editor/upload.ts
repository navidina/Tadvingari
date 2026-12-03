/*
 * Upload a file to the media library: `POST /v1/assets` (upload instructions) → PUT/POST the bytes
 * with progress (XHR) → `POST /v1/assets/:id/complete` (server probe, limits, thumbnail).
 */
import { ACCEPTED_MIME_TYPES, type AssetDto, type AssetKind, type UploadInstructions } from '@tadvingari/shared';
import { ApiError } from '@/lib/api';
import type { EditorApi } from './api';

/** Max source length of the MVP flow on the free plan (server enforces the plan limit too). */
export const MVP_MAX_VIDEO_SECONDS = 180;

export type UploadPhase = 'preparing' | 'uploading' | 'processing' | 'done';

export interface UploadProgress {
  phase: UploadPhase;
  /** 0..1 while uploading. */
  fraction: number;
  loaded: number;
  total: number;
}

export interface UploadOptions {
  kind?: AssetKind;
  teamId?: string | null;
  signal?: AbortSignal;
  onProgress?(p: UploadProgress): void;
}

export function kindForFile(file: Pick<File, 'type' | 'name'>): AssetKind | null {
  const mime = file.type || guessMime(file.name);
  for (const kind of ['video', 'audio', 'image'] as const) if (ACCEPTED_MIME_TYPES[kind].includes(mime)) return kind;
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'image';
  return null;
}

export function guessMime(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = {
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
  };
  return map[ext] ?? 'application/octet-stream';
}

/** Duration of a local media file (seconds) via a detached media element; null when unknown. */
export function probeLocalDuration(file: Blob, timeoutMs = 8000): Promise<number | null> {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    const el = document.createElement(file.type.startsWith('audio/') ? 'audio' : 'video');
    const url = URL.createObjectURL(file);
    let settled = false;
    const done = (v: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve(v);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    el.preload = 'metadata';
    el.muted = true;
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) ? el.duration : null);
    el.onerror = () => done(null);
    el.src = url;
  });
}

function send(instr: UploadInstructions, file: File, mime: string, auth: string | null, opts: UploadOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(instr.method, instr.url);
    for (const [k, v] of Object.entries(instr.headers)) {
      // Browsers set these themselves (and refuse to have them overridden).
      if (!/^(content-length|host)$/i.test(k)) xhr.setRequestHeader(k, v);
    }
    if (auth) xhr.setRequestHeader('authorization', auth);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.({ phase: 'uploading', fraction: e.loaded / e.total, loaded: e.loaded, total: e.total });
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let code = `HTTP_${xhr.status}`;
      let messageFa = 'بارگذاری فایل انجام نشد؛ دوباره تلاش کنید.';
      try {
        const body = JSON.parse(xhr.responseText) as { error?: { code?: string; messageFa?: string } };
        code = body.error?.code ?? code;
        messageFa = body.error?.messageFa ?? messageFa;
      } catch {
        // non-JSON (S3 XML) — keep the generic message
      }
      reject(new ApiError(xhr.status, code, messageFa));
    };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK_ERROR', 'ارتباط قطع شد و فایل بارگذاری نشد؛ اتصال اینترنت را بررسی کنید.'));
    xhr.onabort = () => reject(new DOMException('aborted', 'AbortError'));
    opts.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    if (instr.method === 'PUT') {
      if (!Object.keys(instr.headers).some((k) => k.toLowerCase() === 'content-type')) xhr.setRequestHeader('content-type', mime);
      xhr.send(file);
    } else {
      const form = new FormData();
      form.append(instr.fileField ?? 'file', file, file.name);
      xhr.send(form);
    }
  });
}

/** Upload `file` and return the ready asset. Throws `ApiError` with a Persian message on failure. */
export async function uploadAsset(api: EditorApi, file: File, opts: UploadOptions = {}): Promise<AssetDto> {
  const mime = file.type || guessMime(file.name);
  const kind = opts.kind ?? kindForFile(file);
  if (!kind) throw new ApiError(400, 'UNSUPPORTED_MEDIA', 'این نوع فایل پشتیبانی نمی‌شود؛ ویدیو، صدا یا تصویر انتخاب کنید.');
  opts.onProgress?.({ phase: 'preparing', fraction: 0, loaded: 0, total: file.size });
  const { asset, upload } = await api.createAsset({ kind, filename: file.name || 'upload', mime, sizeBytes: Math.max(1, file.size) }, { teamId: opts.teamId ?? null });
  // The API's authenticated multipart endpoint (non-signed driver) needs the bearer token.
  const needsAuth = upload.url.includes(`/v1/assets/${asset.id}/upload`);
  const token = needsAuth ? api.client.tokens.get()?.accessToken : null;
  await send(upload, file, mime, token ? `Bearer ${token}` : null, opts);
  opts.onProgress?.({ phase: 'processing', fraction: 1, loaded: file.size, total: file.size });
  const done = await api.completeAsset(asset.id);
  opts.onProgress?.({ phase: 'done', fraction: 1, loaded: file.size, total: file.size });
  return done.asset;
}
