import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/*
 * Local fixture server (127.0.0.1, random port): a Persian product page with OpenGraph + JSON-LD
 * for text_to_video's product-link mode, its product photo, and a webhook receiver for the public
 * render API that records every delivery with its raw body.
 */

export interface WebhookDelivery {
  receivedAt: number;
  headers: http.IncomingHttpHeaders;
  rawBody: string;
}

export interface FixtureServer {
  baseUrl: string;
  productUrl: string;
  webhookUrl: string;
  deliveries: WebhookDelivery[];
  /** Product page / image fetches (proves the worker fetched the link). */
  hits: string[];
  close(): Promise<void>;
}

export function productPageHtml(baseUrl: string): string {
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'عطر بهار نارنج',
    description: 'عطر طبیعی بهار نارنج شیراز با ماندگاری بالا، در شیشهٔ ۵۰ میلی‌لیتری.',
    image: [`${baseUrl}/product.png`],
    brand: { '@type': 'Brand', name: 'عطرستان' },
    offers: { '@type': 'Offer', price: '1850000', priceCurrency: 'IRR', availability: 'https://schema.org/InStock' },
  };
  return `<!doctype html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8">
<title>عطر بهار نارنج | عطرستان</title>
<meta property="og:title" content="عطر بهار نارنج">
<meta property="og:description" content="عطر طبیعی بهار نارنج شیراز با ماندگاری بالا.">
<meta property="og:image" content="${baseUrl}/product.png">
<meta property="product:price:amount" content="1850000">
<meta property="product:price:currency" content="IRR">
<script type="application/ld+json">${JSON.stringify(ld)}</script>
</head><body><h1>عطر بهار نارنج</h1><p>عطر طبیعی بهار نارنج شیراز با ماندگاری بالا، در شیشهٔ ۵۰ میلی‌لیتری.</p>
<p>قیمت: ۱٬۸۵۰٬۰۰۰ ریال</p><img src="/product.png" alt="عطر بهار نارنج"></body></html>`;
}

export async function startFixtureServer(productImagePath: string): Promise<FixtureServer> {
  const deliveries: WebhookDelivery[] = [];
  const hits: string[] = [];
  const image = await readFile(productImagePath);
  let baseUrl = '';
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    if (req.method === 'POST' && url.startsWith('/hook')) {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        deliveries.push({ receivedAt: Date.now(), headers: req.headers, rawBody: Buffer.concat(chunks).toString('utf8') });
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
      });
      return;
    }
    hits.push(url);
    if (url.startsWith('/product.png')) {
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': image.length }).end(image);
      return;
    }
    if (url.startsWith('/product')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(productPageHtml(baseUrl));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    baseUrl,
    productUrl: `${baseUrl}/product/attar-bahar-narenj`,
    webhookUrl: `${baseUrl}/hook`,
    deliveries,
    hits,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/**
 * Verify `X-Tadvingari-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>` the way an
 * integrator would (independent of the API's own helper).
 */
export function verifyTadvSignature(secret: string, header: string | undefined, rawBody: string, opts: { nowSec?: number; toleranceSec?: number } = {}): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  const v1 = parts.v1;
  if (!Number.isFinite(t) || !v1) return false;
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - t) > (opts.toleranceSec ?? 300)) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(v1);
  return a.length === b.length && timingSafeEqual(a, b);
}
