// Small in-memory fixed-window rate limiter. One Render web service instance means process memory
// is enough (CLAUDE.md stack note); scale-out would need a shared store. It guards the
// driver-contact endpoint. The client address comes from lib/api/client-ip.ts.

import { ApiError } from '@/lib/api/errors';
import { clientIp } from '@/lib/api/client-ip';
import { env } from '@/lib/env';

export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number };

export type RateLimiter = {
  hit(key: string): RateLimitResult;
  size(): number;
};

export function createRateLimiter(opts: {
  limit: number;
  windowMs: number;
  /** Upper bound on tracked keys, so a flood of distinct keys cannot grow memory without limit. */
  maxKeys?: number;
  now?: () => number;
}): RateLimiter {
  const { limit, windowMs } = opts;
  const maxKeys = opts.maxKeys ?? 10_000;
  const now = opts.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();

  function prune(t: number): void {
    for (const [k, w] of windows) if (t - w.start >= windowMs) windows.delete(k);
    // Still full of live windows: drop the oldest entries (Map keeps insertion order).
    while (windows.size >= maxKeys) {
      const oldest = windows.keys().next();
      if (oldest.done) break;
      windows.delete(oldest.value);
    }
  }

  return {
    hit(key) {
      const t = now();
      let w = windows.get(key);
      if (w && t - w.start >= windowMs) {
        windows.delete(key);
        w = undefined;
      }
      if (!w) {
        if (windows.size >= maxKeys) prune(t);
        w = { start: t, count: 0 };
        windows.set(key, w);
      }
      if (w.count >= limit) {
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((w.start + windowMs - t) / 1000)) };
      }
      w.count += 1;
      return { allowed: true, retryAfterSeconds: 0 };
    },
    size: () => windows.size,
  };
}

// ---------------------------------------------------------------------------------------------
// Public GET lookups (NFR-06, T-03-14). The token in the URL is the only credential of these
// endpoints, so each client IP gets a budget per bucket. Separate limiters keep the 2-second status
// poll of several phones behind one venue IP from being throttled by lookups, and keep downloads
// from being starved by either.

export const PUBLIC_LOOKUP_LIMIT = 120;
export const PUBLIC_STATUS_LIMIT = 300;
export const PUBLIC_FILE_LIMIT = 60;
const PUBLIC_WINDOW_MS = 60_000;

export type PublicLookupBucket = 'lookup' | 'status' | 'file';

/** `multiplier` scales every bucket (RATE_LIMIT_MULTIPLIER, for a pitch room behind one IP); default 1. */
export function createPublicLimiters(now?: () => number, multiplier = 1): Record<PublicLookupBucket, RateLimiter> {
  const opts = { windowMs: PUBLIC_WINDOW_MS, ...(now ? { now } : {}) };
  return {
    lookup: createRateLimiter({ limit: PUBLIC_LOOKUP_LIMIT * multiplier, ...opts }),
    status: createRateLimiter({ limit: PUBLIC_STATUS_LIMIT * multiplier, ...opts }),
    file: createRateLimiter({ limit: PUBLIC_FILE_LIMIT * multiplier, ...opts }),
  };
}

let publicLimiters: Record<PublicLookupBucket, RateLimiter> | undefined;

/** The process-wide limiters, created on first use so the environment is only read at runtime. */
function getPublicLimiters(): Record<PublicLookupBucket, RateLimiter> {
  publicLimiters ??= createPublicLimiters(undefined, env.RATE_LIMIT_MULTIPLIER);
  return publicLimiters;
}

/**
 * Counts one public lookup against the client IP's budget of this bucket and throws
 * 429 RATE_LIMITED (with Retry-After) when it is spent. Without a trusted client address (local dev,
 * tests) there is no IP bucket and nothing is counted, the same rule as the upload route. The error
 * says nothing about whether a token exists. Call it before any database read.
 */
export function enforcePublicLookupLimit(
  request: Request,
  bucket: PublicLookupBucket,
  limiters: Record<PublicLookupBucket, RateLimiter> = getPublicLimiters(),
  /** Trusted proxy hops; default env.TRUSTED_PROXY_HOPS. Tests pass it so no environment is needed. */
  hops?: number,
): void {
  const ip = clientIp(request, hops);
  if (!ip) return;
  const result = limiters[bucket].hit('ip:' + ip);
  if (!result.allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many requests', undefined, {
      'Retry-After': String(result.retryAfterSeconds),
    });
  }
}
