import { ApiError } from '@/lib/api/errors';

/**
 * Per-IP failed-login throttle (T-01-45): 5 failures in 10 minutes block that IP for the rest of
 * the window. In memory, so it holds for one Render instance only (documented limitation; behind
 * several instances it would need a Postgres-backed store).
 */
export type Throttle = {
  /** Throws ApiError 429 LOGIN_THROTTLED when the key is over the limit. */
  check(key: string, now?: number): void;
  fail(key: string, now?: number): void;
  reset(key: string): void;
};

export function createLoginThrottle(max = 5, windowMs = 10 * 60 * 1000): Throttle {
  const failures = new Map<string, number[]>();

  const recent = (key: string, now: number) => {
    const list = (failures.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length > 0) failures.set(key, list);
    else failures.delete(key);
    return list;
  };

  return {
    check(key, now = Date.now()) {
      if (recent(key, now).length >= max) {
        throw new ApiError(429, 'LOGIN_THROTTLED', 'Too many failed attempts. Try again later.');
      }
    },
    fail(key, now = Date.now()) {
      const list = recent(key, now);
      list.push(now);
      failures.set(key, list);
      // Keep the map bounded if someone sprays from many addresses.
      if (failures.size > 10_000) failures.delete(failures.keys().next().value as string);
    },
    reset(key) {
      failures.delete(key);
    },
  };
}

declare global {
  var __loginThrottle: Throttle | undefined;
}

export const loginThrottle: Throttle = (globalThis.__loginThrottle ??= createLoginThrottle());

/** The proxy in front of the app (Render) puts the client first in x-forwarded-for. */
export function clientIp(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for');
  const first = fwd?.split(',')[0]?.trim();
  return first && first.length > 0 ? first : 'unknown';
}
