/* robots.txt (Next reads this file only at the app root). Private app areas are not indexed. */
import type { MetadataRoute } from 'next';

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://tadvingari.ir';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/dashboard', '/admin', '/editor', '/billing', '/wallet', '/settings', '/team', '/teams', '/jobs', '/templates', '/brand', '/developers', '/marketplace', '/referrals', '/login'] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
