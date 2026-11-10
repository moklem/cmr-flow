/**
 * SSRF guard for webhook URLs (D-12, T-02-27). Pure: it never reads the environment, callers decide
 * `allowLocal` from the raw NODE_ENV (development or test only).
 *
 * Node does not call the `lookup` hook for IP-literal hosts, so literals are classified here, and
 * DNS names are checked by `makeSafeLookup` bound to the socket (the checked address is the
 * connected address, no TOCTOU).
 */
import dns from 'node:dns';
import net from 'node:net';

const bl = new net.BlockList();
for (const [net4, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  bl.addSubnet(net4, prefix, 'ipv4');
}
bl.addAddress('::', 'ipv6');
bl.addAddress('::1', 'ipv6');
for (const [net6, prefix] of [
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['2001:db8::', 32],
  ['64:ff9b::', 96],
] as const) {
  bl.addSubnet(net6, prefix, 'ipv6');
}

/** True when the string is not an IP address or lies in a private, loopback, link-local or reserved range. */
export function isBlockedIp(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 0) return true;
  return bl.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}

const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '::1']);

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: string };

export function checkWebhookUrl(raw: string, opts: { allowLocal: boolean }): UrlCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'URL is not valid' };
  }
  if (url.username !== '' || url.password !== '') return { ok: false, reason: 'URL must not contain credentials' };
  let host = url.hostname.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  while (host.endsWith('.')) host = host.slice(0, -1);
  if (host === '') return { ok: false, reason: 'URL has no host' };

  const local = opts.allowLocal && LOCAL_NAMES.has(host);
  if (url.protocol === 'http:') {
    if (!local) return { ok: false, reason: 'Only https URLs are allowed' };
  } else if (url.protocol !== 'https:') {
    return { ok: false, reason: 'Only https URLs are allowed' };
  }
  if (local) return { ok: true, url };

  if (net.isIP(host) !== 0) {
    if (isBlockedIp(host)) return { ok: false, reason: 'Address is not public' };
    return { ok: true, url };
  }
  // A DNS name. Names that parse as numbers were already normalised to dotted form by new URL().
  if (host === 'localhost' || host.endsWith('.localhost')) return { ok: false, reason: 'Host is not public' };
  return { ok: true, url };
}

type LookupCb = (err: NodeJS.ErrnoException | null, address?: string | dns.LookupAddress[], family?: number) => void;
type LookupFn = (hostname: string, options: dns.LookupOptions, cb: LookupCb) => void;

/** `lookup` option for http(s).request: resolves everything, refuses if any answer is blocked. */
export function makeSafeLookup(opts: { allowLocal: boolean; lookup?: typeof dns.lookup }): LookupFn {
  const real = (opts.lookup ?? dns.lookup) as unknown as (h: string, o: dns.LookupOptions, cb: LookupCb) => void;
  return (hostname, options, cb) => {
    real(hostname, { ...options, all: true }, (err, addrs) => {
      if (err) return cb(err);
      const list = (Array.isArray(addrs) ? addrs : []) as dns.LookupAddress[];
      const name = hostname.toLowerCase().replace(/\.+$/, '');
      const allowed = opts.allowLocal && name === 'localhost';
      if (list.length === 0 || (!allowed && list.some((a) => isBlockedIp(a.address)))) {
        return cb(Object.assign(new Error('SSRF_BLOCKED'), { code: 'SSRF_BLOCKED' }));
      }
      if (options.all) return cb(null, list);
      return cb(null, list[0]!.address, list[0]!.family);
    });
  };
}
