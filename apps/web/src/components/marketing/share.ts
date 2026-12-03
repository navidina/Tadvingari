/* Share links of the landing/waitlist (unit tested). */

/** Share link for a joined visitor: the site with share UTM tags (and their referral code, if any). */
export function waitlistShareLink(origin: string, ref: string | null): string {
  const url = new URL('/', origin);
  url.searchParams.set('utm_source', 'waitlist_share');
  url.searchParams.set('utm_medium', 'referral');
  if (ref) url.searchParams.set('ref', ref);
  return url.toString();
}
