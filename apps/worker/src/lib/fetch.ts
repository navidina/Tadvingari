import { assertSafeUrl, guardedLookup, sniffImageMime } from '@tadvingari/ai';
import { Agent, fetch as undiciFetch } from 'undici';

export interface DownloadImageOptions {
  /** Test/dev only: allow private and loopback hosts. */
  allowPrivate?: boolean;
  signal?: AbortSignal;
  /** Default 10 MB. */
  maxBytes?: number;
  /** Default 15 s. */
  timeoutMs?: number;
  maxRedirects?: number;
}

export interface DownloadedImage {
  url: string;
  data: Uint8Array;
  mime: string;
}

let guarded: Agent | null = null;
let open: Agent | null = null;
function agent(allowPrivate: boolean): Agent {
  if (allowPrivate) return (open ??= new Agent({ connections: 8 }));
  return (guarded ??= new Agent({ connections: 16, connect: { lookup: guardedLookup as never } }));
}

/**
 * Download a remote image with SSRF guards (every redirect re-validated, DNS checked at connect
 * time), a byte limit and a timeout. The content is sniffed: only PNG/JPEG/WebP/GIF are accepted.
 * Returns null on any failure (product images are best-effort).
 */
export async function downloadImage(rawUrl: string, opts: DownloadImageOptions = {}): Promise<DownloadedImage | null> {
  const maxBytes = opts.maxBytes ?? 10 * 1024 * 1024;
  const allowPrivate = opts.allowPrivate ?? false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    let url = rawUrl;
    for (let hop = 0; hop <= (opts.maxRedirects ?? 4); hop++) {
      url = (await assertSafeUrl(url, { allowPrivate })).toString();
      const res = await undiciFetch(url, {
        redirect: 'manual',
        signal: ctrl.signal,
        dispatcher: agent(allowPrivate),
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; TadvingariBot/1.0)', accept: 'image/*' },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        await res.body?.cancel();
        url = new URL(res.headers.get('location')!, url).toString();
        continue;
      }
      if (!res.ok || !res.body) {
        await res.body?.cancel();
        return null;
      }
      if (Number.parseInt(res.headers.get('content-length') ?? '0', 10) > maxBytes) {
        await res.body.cancel();
        return null;
      }
      const chunks: Uint8Array[] = [];
      let total = 0;
      for await (const chunk of res.body) {
        total += chunk.byteLength;
        if (total > maxBytes) return null;
        chunks.push(chunk);
      }
      const data = new Uint8Array(Buffer.concat(chunks));
      const mime = sniffImageMime(data);
      if (!mime || mime === 'image/gif') return null;
      return { url, data, mime };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}
