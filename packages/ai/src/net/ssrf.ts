import { lookup } from 'node:dns/promises';
import { lookup as lookupCb, type LookupAddress } from 'node:dns';
import { BlockList, isIP } from 'node:net';

/*
 * SSRF protection for server-side fetches of user-supplied URLs (product links): only http(s)
 * on default/standard ports, no credentials in the URL, and the host must resolve exclusively to
 * public unicast addresses. `guardedLookup` re-checks every resolved address at connect time so a
 * DNS-rebinding answer cannot slip a private IP in after validation.
 */

export class SsrfBlockedError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`blocked URL: ${reason}`);
    this.name = 'SsrfBlockedError';
    this.reason = reason;
  }
}

const blockList = new BlockList();
// IPv4
for (const [net, prefix] of [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local / cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24], // 6to4 relay anycast
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
] as const) {
  blockList.addSubnet(net, prefix, 'ipv4');
}
// IPv6
for (const [net, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['::', 96], // IPv4-compatible (deprecated; ::7f00:1 = 127.0.0.1)
  ['::ffff:0:0:0', 96], // SIIT IPv4-translated
  ['64:ff9b::', 96], // NAT64 (may map to internal IPv4)
  ['64:ff9b:1::', 48],
  ['100::', 64], // discard
  ['2001::', 32], // Teredo
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (deprecated)
  ['ff00::', 8], // multicast
] as const) {
  blockList.addSubnet(net, prefix, 'ipv6');
}

/** True if the IP literal is not a public unicast address. IPv4-mapped/compatible IPv6 is unwrapped. */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return blockList.check(ip, 'ipv4');
  if (family === 6) {
    const lower = ip.toLowerCase().replace(/^\[|\]$/g, '');
    const mapped = /^(?:0{0,4}:){0,4}:?(?:0{0,4}:)?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower) ?? /^::(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return blockList.check(mapped[1]!, 'ipv4');
    const hexMapped = /^(?:0{0,4}:){0,5}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower) ?? /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
    if (hexMapped) {
      const hi = Number.parseInt(hexMapped[1]!, 16);
      const lo = Number.parseInt(hexMapped[2]!, 16);
      return blockList.check(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, 'ipv4');
    }
    return blockList.check(lower, 'ipv6');
  }
  return true;
}

const ALLOWED_PORTS = new Set(['', '80', '443', '8080', '8443']);
const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.intranet', '.corp'];

export interface UrlGuardOptions {
  /** Testing / trusted internal use only: allow private and loopback addresses. */
  allowPrivate?: boolean;
  /** Ports allowed besides the defaults (80, 443, 8080, 8443). */
  extraPorts?: string[];
}

/** Validate URL syntax/scheme/port/host name (no DNS). Returns the parsed URL. */
export function assertSafeUrlSyntax(raw: string | URL, opts: UrlGuardOptions = {}): URL {
  let url: URL;
  try {
    url = new URL(String(raw));
  } catch {
    throw new SsrfBlockedError('invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SsrfBlockedError(`scheme ${url.protocol} not allowed`);
  if (url.username || url.password) throw new SsrfBlockedError('credentials in URL');
  if (!ALLOWED_PORTS.has(url.port) && !opts.extraPorts?.includes(url.port) && !opts.allowPrivate) throw new SsrfBlockedError(`port ${url.port} not allowed`);
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) throw new SsrfBlockedError('empty host');
  if (opts.allowPrivate) return url;
  if (host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) throw new SsrfBlockedError(`host ${host} not allowed`);
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new SsrfBlockedError(`address ${host} is not public`);
  } else if (!host.includes('.')) {
    throw new SsrfBlockedError(`single-label host ${host} not allowed`);
  } else if (/^[0-9.]+$/.test(host) || /^0x/i.test(host)) {
    // numeric shorthands like 2130706433 / 0x7f.1 are normalized by WHATWG URL, but be strict
    throw new SsrfBlockedError(`numeric host ${host} not allowed`);
  }
  return url;
}

/** Validate a URL including DNS resolution of its host (all answers must be public). */
export async function assertSafeUrl(raw: string | URL, opts: UrlGuardOptions = {}): Promise<URL> {
  const url = assertSafeUrlSyntax(raw, opts);
  if (opts.allowPrivate) return url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return url;
  let addrs: LookupAddress[];
  try {
    addrs = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new SsrfBlockedError(`cannot resolve ${host}`);
  }
  if (!addrs.length) throw new SsrfBlockedError(`cannot resolve ${host}`);
  const bad = addrs.find((a) => isPrivateAddress(a.address));
  if (bad) throw new SsrfBlockedError(`${host} resolves to non-public ${bad.address}`);
  return url;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/**
 * `dns.lookup`-compatible function for undici's `connect.lookup`: resolves and rejects any
 * non-public answer at connection time (DNS-rebinding safe).
 */
export function guardedLookup(hostname: string, options: { all?: boolean; family?: number } | number, callback: LookupCallback): void {
  const opts = typeof options === 'number' ? { family: options } : options;
  lookupCb(hostname, { ...opts, all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err, opts.all ? [] : '', 0);
    const list = addresses as LookupAddress[];
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (bad || !list.length) {
      const e = new SsrfBlockedError(bad ? `${hostname} resolves to non-public ${bad.address}` : `cannot resolve ${hostname}`) as Error & NodeJS.ErrnoException;
      e.code = 'ESSRFBLOCKED';
      return callback(e, opts.all ? [] : '', 0);
    }
    if (opts.all) return callback(null, list);
    return callback(null, list[0]!.address, list[0]!.family);
  });
}
