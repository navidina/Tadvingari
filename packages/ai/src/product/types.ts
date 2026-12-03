/** Product data extracted from a shop page (text-to-video from a product link). */
export interface ProductPrice {
  /** Numeric amount in `currency` units. */
  amount: number;
  /** ISO-like code: 'IRR' (rial), 'IRT' (toman), 'USD', … */
  currency: string;
  /** Original text as shown on the page, if any. */
  display?: string;
}

export interface ProductInfo {
  /** Final URL after redirects. */
  url: string;
  title: string;
  description?: string;
  price?: ProductPrice;
  /** Previous price when the page shows a discount. */
  originalPrice?: ProductPrice;
  /** Absolute image URLs (deduplicated, best first). */
  images: string[];
  brand?: string;
  siteName?: string;
  availability?: 'in_stock' | 'out_of_stock' | 'preorder' | 'unknown';
  sku?: string;
  /** Which extractors produced data (debugging/analytics). */
  sources: ('json-ld' | 'opengraph' | 'microdata' | 'meta' | 'heuristic')[];
}
