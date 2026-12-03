import { afterEach, describe, expect, it } from 'vitest';
import {
  ProductFetchError,
  SsrfBlockedError,
  assertSafeUrl,
  assertSafeUrlSyntax,
  decodeEntities,
  extractProductFromHtml,
  fetchHtml,
  fetchProductPage,
  findPersianPrices,
  guardedLookup,
  isPrivateAddress,
  parsePriceNumber,
  toProviderError,
} from '../src/index';
import { sendJson, startFakeServer, type FakeServer } from './helpers';

describe('SSRF guard', () => {
  it('classifies private and reserved addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::a00:1']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '185.143.232.1', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
    expect(isPrivateAddress('not-an-ip')).toBe(true);
  });

  it('rejects bad schemes, credentials, ports and internal host names', () => {
    const bad = [
      'file:///etc/passwd',
      'ftp://example.com/x',
      'gopher://example.com',
      'javascript:alert(1)',
      'http://user:pass@example.com/',
      'http://example.com:22/',
      'http://localhost/',
      'http://LOCALHOST:8080/',
      'http://api.localhost/',
      'http://printer.local/',
      'http://metadata.internal/',
      'http://intranet/',
      'http://127.0.0.1/',
      'http://2130706433/',
      'http://0x7f.0.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'not a url',
    ];
    for (const u of bad) expect(() => assertSafeUrlSyntax(u), u).toThrow(SsrfBlockedError);
    for (const u of ['https://www.digikala.com/product/dkp-1/', 'http://shop.example.ir:8080/p/1', 'https://8.8.8.8/']) {
      expect(assertSafeUrlSyntax(u).toString()).toBe(new URL(u).toString());
    }
    expect(assertSafeUrlSyntax('http://example.com:3000/', { extraPorts: ['3000'] }).port).toBe('3000');
  });

  it('checks DNS answers and blocks rebinding at connect time', async () => {
    await expect(assertSafeUrl('http://127.0.0.1/')).rejects.toBeInstanceOf(SsrfBlockedError);
    await expect(assertSafeUrl('http://unresolvable-host.invalid/')).rejects.toThrow(/cannot resolve|not allowed/);
    await expect(assertSafeUrl('http://127.0.0.1:9/', { allowPrivate: true })).resolves.toBeInstanceOf(URL);
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => guardedLookup('localhost', { all: true }, (e) => resolve(e)));
    expect(err).toBeInstanceOf(SsrfBlockedError);
    expect(err!.code).toBe('ESSRFBLOCKED');
  });
});

describe('product extraction', () => {
  it('reads JSON-LD Product inside @graph with offers and brand', () => {
    const html = `<html><head>
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"x"},
        {"@type":"Product","name":"کفش ورزشي مدل &quot;رانر&quot;","description":"<p>سبک و راحت</p>","sku":"DK-1","brand":{"@type":"Brand","name":"نایک"},
         "image":["/img/1.jpg",{"url":"https://cdn.shop.ir/2.jpg"}],
         "offers":{"@type":"AggregateOffer","lowPrice":"1250000","highPrice":"1500000","priceCurrency":"IRR","availability":"https://schema.org/InStock"}}]}</script>
      <meta property="og:site_name" content="فروشگاه نمونه"><meta property="og:image" content="https://cdn.shop.ir/2.jpg">
      </head><body></body></html>`;
    const p = extractProductFromHtml(html, 'https://shop.ir/p/1');
    expect(p).toMatchObject({
      title: 'کفش ورزشی مدل "رانر"',
      description: 'سبک و راحت',
      sku: 'DK-1',
      brand: 'نایک',
      siteName: 'فروشگاه نمونه',
      availability: 'in_stock',
      price: { amount: 1250000, currency: 'IRR' },
      originalPrice: { amount: 1500000, currency: 'IRR' },
    });
    expect(p.images).toEqual(['https://shop.ir/img/1.jpg', 'https://cdn.shop.ir/2.jpg']);
    expect(p.sources).toContain('json-ld');
  });

  it('falls back to OpenGraph, microdata and title tags', () => {
    const og = extractProductFromHtml(
      `<meta property="og:title" content="ساعت مچی"><meta property="og:description" content="ضد آب"><meta property="product:price:amount" content="۲۵۰٬۰۰۰"><meta property="product:price:currency" content="تومان"><meta property="og:image" content="//cdn.x.ir/a.png">`,
      'https://x.ir/p',
    );
    expect(og).toMatchObject({ title: 'ساعت مچی', description: 'ضد آب', price: { amount: 250000, currency: 'IRT' }, images: ['https://cdn.x.ir/a.png'], availability: 'unknown' });
    expect(og.sources).toEqual(['opengraph']);

    const md = extractProductFromHtml(
      `<title>کیف چرمی | فروشگاه</title><span itemprop="price" content="990000"></span><meta itemprop="priceCurrency" content="IRR"><img src="/logo.png"><img src="/p/bag.jpg" width="600">`,
      'https://y.ir/bag',
    );
    expect(md).toMatchObject({ title: 'کیف چرمی', price: { amount: 990000, currency: 'IRR' }, images: ['https://y.ir/p/bag.jpg'] });
    expect(md.sources).toEqual(expect.arrayContaining(['microdata', 'meta', 'heuristic']));
  });

  it('finds Persian prices in visible text, preferring the sale price', () => {
    const html = `<h1>گوشی موبایل</h1><div>قیمت قبل: <del>۱۲٬۰۰۰٬۰۰۰ تومان</del></div><div>قیمت نهایی: ۹٬۵۰۰٬۰۰۰ تومان</div><script>var p="1 تومان"</script>`;
    const p = extractProductFromHtml(html, 'https://z.ir/');
    expect(p.price).toMatchObject({ amount: 9_500_000, currency: 'IRT' });
    expect(p.originalPrice).toMatchObject({ amount: 12_000_000, currency: 'IRT' });
    expect(findPersianPrices('فقط ۵۰۰ تومان')).toEqual([]);
  });

  it('parses numbers and entities', () => {
    expect(parsePriceNumber('۱۲۵٬۰۰۰')).toBe(125000);
    expect(parsePriceNumber('125.000')).toBe(125000);
    expect(parsePriceNumber('19.99')).toBe(19.99);
    expect(parsePriceNumber('٣٤٥')).toBe(345);
    expect(parsePriceNumber('رایگان')).toBeUndefined();
    expect(parsePriceNumber(0)).toBeUndefined();
    expect(decodeEntities('&lt;b&gt; &#1587;&#x644;&#1575;&#1605; &amp;')).toBe('<b> سلام &');
  });

  it('uses the host name as a title of last resort', () => {
    expect(extractProductFromHtml('<p>hi</p>', 'https://empty.ir/x').title).toBe('empty.ir');
  });
});

describe('product page fetching', () => {
  let s: FakeServer | null = null;
  afterEach(async () => {
    await s?.close();
    s = null;
  });

  it('follows redirects, decodes charset and extracts', async () => {
    s = await startFakeServer((req, res) => {
      if (req.url === '/short') {
        res.writeHead(302, { location: '/product/1' });
        return res.end();
      }
      if (req.url === '/product/1') {
        res.writeHead(200, { 'content-type': 'text/html; charset=windows-1256' });
        // "سلام" in windows-1256
        return res.end(Buffer.concat([Buffer.from('<meta property="og:title" content="'), Buffer.from([0xd3, 0xe1, 0xc7, 0xe3]), Buffer.from('">')]));
      }
      if (req.url === '/json') return sendJson(res, 200, {});
      if (req.url === '/big') {
        res.writeHead(200, { 'content-type': 'text/html', 'content-length': '999999' });
        return res.end('x'.repeat(999_999));
      }
      if (req.url === '/loop') {
        res.writeHead(301, { location: '/loop' });
        return res.end();
      }
      if (req.url === '/slow') return setTimeout(() => res.end('<p>late</p>'), 500);
      res.writeHead(404);
      res.end();
    });
    const p = await fetchProductPage(`${s.url}/short`, { allowPrivate: true });
    expect(p.url).toBe(`${s.url}/product/1`);
    expect(p.title).toBe('سلام');
    expect(s.requests[0]!.headers['accept-language']).toMatch(/^fa-IR/);

    const err = (path: string, extra = {}) => fetchHtml(`${s!.url}${path}`, { allowPrivate: true, ...extra }).catch((e: unknown) => e as ProductFetchError);
    expect(await err('/json')).toMatchObject({ code: 'not_html' });
    expect(await err('/big', { maxBytes: 1000 })).toMatchObject({ code: 'too_large' });
    expect(await err('/loop', { maxRedirects: 2 })).toMatchObject({ code: 'http', message: 'too many redirects' });
    expect(await err('/missing')).toMatchObject({ code: 'http', status: 404 });
    const slow = await err('/slow', { timeoutMs: 100 });
    expect(slow).toMatchObject({ code: 'timeout' });
    expect((slow as ProductFetchError).messageFa).toMatch(/به‌موقع/);
    expect(toProviderError(slow)).toMatchObject({ kind: 'timeout', provider: 'product-link' });
  });

  it('blocks private targets without allowPrivate, with Persian UI messages', async () => {
    const blocked = await fetchHtml('http://127.0.0.1:8080/').catch((e: unknown) => e as ProductFetchError);
    expect(blocked).toBeInstanceOf(ProductFetchError);
    expect(blocked).toMatchObject({ code: 'blocked' });
    expect(toProviderError(blocked)).toMatchObject({ kind: 'bad_request' });
    expect((blocked as ProductFetchError).messageFa).toMatch(/مجاز نیست/);

    // Redirect targets go through the same guard on every hop.
    expect(() => assertSafeUrlSyntax('http://169.254.169.254/latest/meta-data/')).toThrow(/not public/);
  });
});
