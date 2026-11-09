import { env } from '@/lib/env';

const MAX_IP_LENGTH = 64;

/**
 * Pure part of {@link clientIp}. Every trusted proxy appends the address it saw to the END of
 * x-forwarded-for, so the entries on the left are whatever the client chose to send. With N
 * trusted proxy hops the client address is the Nth entry from the right (N = 1 on Render: the
 * last entry). With fewer entries than hops a trusted proxy is missing, so the leftmost entry is
 * used. `hops` 0 means no proxy is trusted: the header is ignored.
 */
export function clientIpFromHeader(xff: string | null, hops: number): string | undefined {
  if (hops <= 0 || !xff) return undefined;
  const entries = xff
    .split(',')
    .map((e) => e.trim())
    .filter((e) => e.length > 0);
  if (entries.length === 0) return undefined;
  const ip = entries[Math.max(0, entries.length - hops)];
  return ip && ip.length <= MAX_IP_LENGTH ? ip : undefined;
}

/**
 * The client address as seen by the trusted proxy (env TRUSTED_PROXY_HOPS, default 1). Returns
 * undefined when the request did not come through a trusted proxy (no header; local dev, tests).
 *
 * Policy for undefined: callers must NOT fall back to one shared bucket such as "unknown", because
 * then every such client would share one limit. Rate limiters therefore skip the IP bucket and use
 * a key that belongs to the request itself (login: the username, contact: the status token).
 * On Render the proxy always adds the header, and a client cannot remove it.
 */
export function clientIp(request: Request, hops: number = env.TRUSTED_PROXY_HOPS): string | undefined {
  return clientIpFromHeader(request.headers.get('x-forwarded-for'), hops);
}
