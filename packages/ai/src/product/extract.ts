import { normalizePersian, toEnglishDigits } from '@tadvingari/shared';
import type { ProductInfo, ProductPrice } from './types';

/*
 * Structure-agnostic product extraction from raw HTML (no DOM dependency): JSON-LD Product
 * (incl. @graph, arrays, ProductGroup/offers/AggregateOffer), OpenGraph/product meta tags,
 * schema.org microdata, and Persian price heuristics ("۱۲۵٬۰۰۰ تومان") for Iranian shops
 * (Digikala-like, WooCommerce, custom stores).
 */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', zwnj: '‌', rlm: '', lrm: '' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function clean(s: string | undefined | null): string | undefined {
  if (s === undefined || s === null) return undefined;
  const t = normalizePersian(decodeEntities(String(s)).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')).trim();
  return t || undefined;
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    attrs[m[1]!.toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? m[5] ?? '');
  }
  return attrs;
}

/** All <meta> tags as name/property → content (first occurrence wins; images collected). */
function readMeta(html: string): { map: Map<string, string>; images: string[] } {
  const map = new Map<string, string>();
  const images: string[] = [];
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = parseAttributes(m[0]);
    const key = (a.property ?? a.name ?? a.itemprop ?? '').toLowerCase();
    const content = a.content;
    if (!key || content === undefined) continue;
    if ((key === 'og:image' || key === 'og:image:url' || key === 'og:image:secure_url' || key === 'twitter:image') && content) images.push(content);
    if (!map.has(key)) map.set(key, content);
  }
  return { map, images };
}

function* walkJson(node: unknown): Generator<Record<string, unknown>> {
  if (Array.isArray(node)) {
    for (const n of node) yield* walkJson(n);
  } else if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    yield obj;
    if (obj['@graph']) yield* walkJson(obj['@graph']);
    if (obj.mainEntity) yield* walkJson(obj.mainEntity);
    if (obj.hasVariant) yield* walkJson(obj.hasVariant);
  }
}

function typeIs(obj: Record<string, unknown>, ...types: string[]): boolean {
  const t = obj['@type'];
  const list = Array.isArray(t) ? t : [t];
  return list.some((x) => typeof x === 'string' && types.includes(x.replace(/^https?:\/\/schema\.org\//, '')));
}

function readJsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    const raw = m[1]!.trim().replace(/^<!--|-->$/g, '');
    try {
      const parsed: unknown = JSON.parse(raw);
      for (const obj of walkJson(parsed)) if (typeIs(obj, 'Product', 'ProductGroup', 'IndividualProduct')) out.push(obj);
    } catch {
      // invalid JSON-LD is common; ignore
    }
  }
  return out;
}

/** Parse a price number that may use Persian/Arabic digits and separators (٬ , . ، space). */
export function parsePriceNumber(raw: string | number | undefined | null): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : undefined;
  let s = toEnglishDigits(String(raw)).replace(/[٬,\s٬‌]/g, '').replace(/٫/g, '.');
  // "125.000" with 3-digit groups → thousands separator
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const m = /\d+(\.\d+)?/.exec(s);
  if (!m) return undefined;
  const n = Number.parseFloat(m[0]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function normalizeCurrency(c: string | undefined): string {
  const s = (c ?? '').trim().toUpperCase();
  if (!s) return 'IRR';
  if (['IRT', 'TOMAN', 'TOMANS', 'تومان'].includes(s) || s.includes('تومان')) return 'IRT';
  if (['IRR', 'RIAL', 'RIALS', 'ریال'].includes(s) || s.includes('ریال')) return 'IRR';
  return s;
}

function offerPrice(offers: unknown): { price?: ProductPrice; original?: ProductPrice; availability?: ProductInfo['availability'] } {
  const list = Array.isArray(offers) ? offers : offers ? [offers] : [];
  for (const o of list) {
    if (!o || typeof o !== 'object') continue;
    const offer = o as Record<string, unknown>;
    const spec = offer.priceSpecification as Record<string, unknown> | undefined;
    const amount = parsePriceNumber((offer.price ?? offer.lowPrice ?? spec?.price) as string | number | undefined);
    if (amount === undefined) continue;
    const currency = normalizeCurrency((offer.priceCurrency ?? spec?.priceCurrency) as string | undefined);
    const avail = String(offer.availability ?? '').toLowerCase();
    const availability: ProductInfo['availability'] = avail.includes('instock')
      ? 'in_stock'
      : avail.includes('outofstock') || avail.includes('soldout')
        ? 'out_of_stock'
        : avail.includes('preorder')
          ? 'preorder'
          : 'unknown';
    const highPrice = parsePriceNumber(offer.highPrice as string | number | undefined);
    return { price: { amount, currency }, ...(highPrice && highPrice > amount ? { original: { amount: highPrice, currency } } : {}), availability };
  }
  return {};
}

function images(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list
    .map((v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? ((v as Record<string, unknown>).url ?? (v as Record<string, unknown>).contentUrl) : undefined))
    .filter((v): v is string => typeof v === 'string' && v.length > 0);
}

const PRICE_RE = /([0-9۰-۹٠-٩][0-9۰-۹٠-٩٬,.\s]{2,18})\s*(تومان|ریال)/g;

/** Find "<number> تومان|ریال" in visible text; prefers prices near "قیمت". Returns [price, original?]. */
export function findPersianPrices(text: string): ProductPrice[] {
  const found: { price: ProductPrice; index: number; score: number }[] = [];
  let prevEnd = 0;
  for (const m of text.matchAll(PRICE_RE)) {
    const index = m.index ?? 0;
    // context = label right before this price, never reaching back into the previous price
    const before = text.slice(Math.max(prevEnd, index - 40), index);
    prevEnd = index + m[0].length;
    const amount = parsePriceNumber(m[1]);
    if (!amount || amount < 1000) continue;
    let score = 0;
    if (/قیمت|مبلغ|فروش|پرداخت/.test(before)) score += 2;
    if (/نهایی|با تخفیف|ویژه/.test(before)) score += 1;
    if (/قبل|اصلی|بدون تخفیف|قدیم/.test(before)) score -= 2;
    found.push({ price: { amount, currency: m[2] === 'تومان' ? 'IRT' : 'IRR', display: `${m[1]!.trim()} ${m[2]}` }, index, score });
  }
  return found.sort((a, b) => b.score - a.score || a.index - b.index).map((f) => f.price);
}

function visibleText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  ).replace(/\s+/g, ' ');
}

function absolutize(src: string, base: string): string | undefined {
  try {
    const u = new URL(src.trim(), base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Extract product data from an HTML document fetched from `url`. */
export function extractProductFromHtml(html: string, url: string): ProductInfo {
  const sources = new Set<ProductInfo['sources'][number]>();
  const { map: meta, images: metaImages } = readMeta(html);
  const ld = readJsonLd(html);
  const product = ld.find((p) => p.offers) ?? ld[0];

  let title: string | undefined;
  let description: string | undefined;
  let price: ProductPrice | undefined;
  let originalPrice: ProductPrice | undefined;
  let availability: ProductInfo['availability'];
  let brand: string | undefined;
  let sku: string | undefined;
  const imgs: string[] = [];

  if (product) {
    sources.add('json-ld');
    title = clean(product.name as string);
    description = clean(product.description as string);
    const o = offerPrice(product.offers);
    price = o.price;
    originalPrice = o.original;
    availability = o.availability;
    const b = product.brand;
    brand = clean(typeof b === 'string' ? b : b && typeof b === 'object' ? ((b as Record<string, unknown>).name as string) : undefined);
    sku = clean((product.sku ?? product.mpn) as string);
    imgs.push(...images(product.image));
  }

  const og = (k: string) => meta.get(k);
  if (og('og:title') || og('og:image') || og('product:price:amount')) sources.add('opengraph');
  title ??= clean(og('og:title') ?? og('twitter:title'));
  description ??= clean(og('og:description') ?? og('twitter:description'));
  imgs.push(...metaImages);
  if (!price) {
    const amount = parsePriceNumber(og('product:price:amount') ?? og('og:price:amount'));
    if (amount) price = { amount, currency: normalizeCurrency(og('product:price:currency') ?? og('og:price:currency')) };
  }
  if (!availability && og('product:availability')) {
    const a = og('product:availability')!.toLowerCase();
    availability = a.includes('out') ? 'out_of_stock' : a.includes('pre') ? 'preorder' : a.includes('in') ? 'in_stock' : 'unknown';
  }
  brand ??= clean(og('product:brand'));

  // microdata: itemprop="price" content="..." / itemprop="name"
  if (!price) {
    const m = /<[^>]+itemprop\s*=\s*["']price["'][^>]*>/i.exec(html);
    if (m) {
      const a = parseAttributes(m[0]);
      const amount = parsePriceNumber(a.content ?? a.value);
      const cur = /<[^>]+itemprop\s*=\s*["']priceCurrency["'][^>]*>/i.exec(html);
      if (amount) {
        price = { amount, currency: normalizeCurrency(cur ? parseAttributes(cur[0]).content : undefined) };
        sources.add('microdata');
      }
    }
  }

  if (!title || !description) {
    const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
    const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    const before = { title, description };
    title ??= clean(h1?.[1]) ?? clean(t?.[1]?.split(/\s[|\-–—]\s/)[0]);
    description ??= clean(meta.get('description'));
    if (before.title !== title || before.description !== description) sources.add('meta');
  }

  if (!price) {
    const prices = findPersianPrices(visibleText(html));
    if (prices.length) {
      price = prices[0];
      sources.add('heuristic');
      const higher = prices.slice(1).find((p) => p.currency === price!.currency && p.amount > price!.amount && p.amount < price!.amount * 5);
      if (higher) originalPrice = higher;
    }
  }

  if (imgs.length === 0) {
    for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
      const a = parseAttributes(m[0]);
      const src = a['data-src'] ?? a.src;
      if (!src || /logo|icon|sprite|avatar|placeholder|data:/i.test(src)) continue;
      const w = Number.parseInt(a.width ?? '0', 10);
      if (w && w < 200) continue;
      imgs.push(src);
      if (imgs.length >= 6) break;
    }
    if (imgs.length) sources.add('heuristic');
  }

  const seen = new Set<string>();
  const absImages = imgs
    .map((i) => absolutize(i, url))
    .filter((i): i is string => Boolean(i))
    .filter((i) => (seen.has(i) ? false : (seen.add(i), true)))
    .slice(0, 12);

  return {
    url,
    title: title ?? new URL(url).hostname,
    ...(description ? { description: description.slice(0, 3000) } : {}),
    ...(price ? { price } : {}),
    ...(originalPrice ? { originalPrice } : {}),
    images: absImages,
    ...(brand ? { brand } : {}),
    ...(clean(meta.get('og:site_name')) ? { siteName: clean(meta.get('og:site_name')) } : {}),
    availability: availability ?? 'unknown',
    ...(sku ? { sku } : {}),
    sources: [...sources],
  };
}
