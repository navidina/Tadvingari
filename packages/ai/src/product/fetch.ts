import { Agent, fetch as undiciFetch } from 'undici';
import { ProviderError } from '../errors';
import { assertSafeUrl, guardedLookup, SsrfBlockedError, type UrlGuardOptions } from '../net/ssrf';
import { extractProductFromHtml } from './extract';
import type { ProductInfo } from './types';

export interface FetchProductOptions extends UrlGuardOptions {
  /** Total time budget (all redirects + body). Default 10 s. */
  timeoutMs?: number;
  /** Max HTML bytes read. Default 3 MB. */
  maxBytes?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
  userAgent?: string;
}

export class ProductFetchError extends Error {
  readonly code: 'blocked' | 'timeout' | 'http' | 'not_html' | 'too_large' | 'network';
  readonly status?: number;
  constructor(code: ProductFetchError['code'], message: string, status?: number) {
    super(message);
    this.name = 'ProductFetchError';
    this.code = code;
    this.status = status;
  }
  /** Persian message for the UI. */
  get messageFa(): string {
    switch (this.code) {
      case 'blocked':
        return 'این آدرس مجاز نیست. لطفاً لینک عمومی صفحهٔ محصول را وارد کنید.';
      case 'timeout':
        return 'صفحهٔ محصول به‌موقع پاسخ نداد. دوباره تلاش کنید.';
      case 'http':
        return 'صفحهٔ محصول در دسترس نیست.';
      case 'not_html':
        return 'این لینک به یک صفحهٔ وب اشاره نمی‌کند.';
      case 'too_large':
        return 'صفحهٔ محصول بیش از حد بزرگ است.';
      default:
        return 'دریافت صفحهٔ محصول ناموفق بود.';
    }
  }
}

let guardedAgent: Agent | null = null;
let openAgent: Agent | null = null;
function agentFor(allowPrivate: boolean): Agent {
  if (allowPrivate) return (openAgent ??= new Agent({ connections: 16 }));
  return (guardedAgent ??= new Agent({ connections: 64, connect: { lookup: guardedLookup as never } }));
}

function charsetOf(contentType: string, head: Uint8Array): string {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const sniff = Buffer.from(head.subarray(0, 4096)).toString('latin1');
  const meta = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(sniff)?.[1];
  return (meta ?? 'utf-8').toLowerCase();
}

function decode(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** Fetch a public HTML page with SSRF guards (every redirect re-validated, DNS checked at connect). */
export async function fetchHtml(rawUrl: string, opts: FetchProductOptions = {}): Promise<{ url: string; html: string }> {
  const allowPrivate = opts.allowPrivate ?? false;
  const maxBytes = opts.maxBytes ?? 3 * 1024 * 1024;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 10_000);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    let url = rawUrl;
    for (let hop = 0; hop <= (opts.maxRedirects ?? 5); hop++) {
      try {
        url = (await assertSafeUrl(url, opts)).toString();
      } catch (err) {
        throw new ProductFetchError('blocked', (err as Error).message);
      }
      let res: Awaited<ReturnType<typeof undiciFetch>>;
      try {
        res = await undiciFetch(url, {
          redirect: 'manual',
          signal: ctrl.signal,
          dispatcher: agentFor(allowPrivate),
          headers: {
            'user-agent': opts.userAgent ?? 'Mozilla/5.0 (compatible; TadvingariBot/1.0)',
            accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
            'accept-language': 'fa-IR,fa;q=0.9,en;q=0.6',
          },
        });
      } catch (err) {
        if (ctrl.signal.aborted) throw new ProductFetchError('timeout', `timed out fetching ${url}`);
        const cause = (err as { cause?: unknown }).cause;
        if (cause instanceof SsrfBlockedError || (cause as { code?: string } | undefined)?.code === 'ESSRFBLOCKED') {
          throw new ProductFetchError('blocked', (cause as Error).message);
        }
        throw new ProductFetchError('network', `network error fetching ${url}: ${(err as Error).message}`);
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        await res.body?.cancel();
        url = new URL(res.headers.get('location')!, url).toString();
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel();
        throw new ProductFetchError('http', `HTTP ${res.status} from ${url}`, res.status);
      }
      const type = res.headers.get('content-type') ?? '';
      if (type && !/text\/html|application\/xhtml\+xml/i.test(type)) {
        await res.body?.cancel();
        throw new ProductFetchError('not_html', `not an HTML page (${type})`);
      }
      const declared = Number.parseInt(res.headers.get('content-length') ?? '0', 10);
      if (declared > maxBytes) {
        await res.body?.cancel();
        throw new ProductFetchError('too_large', `page is ${declared} bytes`);
      }
      const chunks: Uint8Array[] = [];
      let total = 0;
      if (res.body) {
        try {
          for await (const chunk of res.body) {
            total += chunk.byteLength;
            if (total > maxBytes) {
              // keep what we have: product meta is in the <head>
              chunks.push(chunk.subarray(0, chunk.byteLength - (total - maxBytes)));
              break;
            }
            chunks.push(chunk);
          }
        } catch (err) {
          if (ctrl.signal.aborted) throw new ProductFetchError('timeout', `timed out reading ${url}`);
          throw new ProductFetchError('network', `failed reading ${url}: ${(err as Error).message}`);
        }
      }
      const bytes = Buffer.concat(chunks);
      return { url, html: decode(bytes, charsetOf(type, bytes)) };
    }
    throw new ProductFetchError('http', 'too many redirects');
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

/** Fetch a product page and extract title/price/images/description. */
export async function fetchProductPage(url: string, opts: FetchProductOptions = {}): Promise<ProductInfo> {
  const page = await fetchHtml(url, opts);
  return extractProductFromHtml(page.html, page.url);
}

/** Map product-fetch errors to provider errors (for job error reporting). */
export function toProviderError(err: unknown): ProviderError {
  if (err instanceof ProductFetchError) {
    return new ProviderError(err.message, { provider: 'product-link', kind: err.code === 'timeout' ? 'timeout' : 'bad_request', status: err.status, cause: err });
  }
  return new ProviderError((err as Error).message ?? String(err), { provider: 'product-link', kind: 'unavailable', cause: err });
}
