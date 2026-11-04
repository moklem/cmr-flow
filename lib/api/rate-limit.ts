// Small in-memory fixed-window rate limiter. One Render web service instance means process memory
// is enough (CLAUDE.md stack note); scale-out would need a shared store. Today it guards only the
// driver-contact endpoint; the other field endpoints have no limiter yet.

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

/** First hop of x-forwarded-for (Render's proxy). */
export function clientIp(request: Request): string | undefined {
  const xff = request.headers.get('x-forwarded-for');
  return xff ? xff.split(',')[0]?.trim() || undefined : undefined;
}
