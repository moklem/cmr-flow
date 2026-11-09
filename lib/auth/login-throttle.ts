import { ApiError } from '@/lib/api/errors';

/**
 * Failed-login throttle (T-01-45): at most `max` attempts per key in `windowMs`. Every attempt is
 * counted when it STARTS (`reserve`, synchronous), not when it fails, so N parallel requests
 * cannot all pass the check before the first failure is recorded. A successful login clears the
 * keys (`reset`). In memory, so it holds for one Render instance only (documented limitation;
 * behind several instances it would need a Postgres-backed store).
 */
export type Throttle = {
  /** Counts one attempt for the key, or throws ApiError 429 LOGIN_THROTTLED when the key is at the limit. */
  reserve(key: string, now?: number): void;
  reset(key: string): void;
};

export function createLoginThrottle(max = 5, windowMs = 10 * 60 * 1000): Throttle {
  const attempts = new Map<string, number[]>();

  const recent = (key: string, now: number) => {
    const list = (attempts.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length > 0) attempts.set(key, list);
    else attempts.delete(key);
    return list;
  };

  return {
    reserve(key, now = Date.now()) {
      const list = recent(key, now);
      if (list.length >= max) {
        throw new ApiError(429, 'LOGIN_THROTTLED', 'Too many failed attempts. Try again later.');
      }
      list.push(now);
      attempts.set(key, list);
      // Keep the map bounded if someone sprays from many keys.
      if (attempts.size > 10_000) attempts.delete(attempts.keys().next().value as string);
    },
    reset(key) {
      attempts.delete(key);
    },
  };
}

declare global {
  var __loginThrottleIp: Throttle | undefined;
  var __loginThrottleUser: Throttle | undefined;
}

/** 5 attempts per 10 minutes per client address. */
export const ipThrottle: Throttle = (globalThis.__loginThrottleIp ??= createLoginThrottle(5));
/**
 * 10 attempts per 10 minutes per username (case-insensitive). Looser than the IP limit so that a
 * stranger cannot lock a clerk out with the first five tries; it still stops guessing against one
 * account from many addresses, and it is the only limit for requests without a trusted client address.
 */
export const userThrottle: Throttle = (globalThis.__loginThrottleUser ??= createLoginThrottle(10));

const userKey = (username: string) => username.trim().toLowerCase();

/**
 * Count one login attempt on both limits, synchronously. Call it BEFORE any await in the handler.
 * `ip` is undefined when the request carries no trusted client address: it then gets no IP bucket
 * (never a shared "unknown" one) and only the username limit applies.
 */
export function reserveLoginAttempt(
  ip: string | undefined,
  username: string,
  throttles: { ip: Throttle; user: Throttle } = { ip: ipThrottle, user: userThrottle },
  now?: number,
): void {
  if (ip) throttles.ip.reserve(ip, now);
  throttles.user.reserve(userKey(username), now);
}

/** A successful login clears the counters of that address and that username. */
export function clearLoginAttempts(
  ip: string | undefined,
  username: string,
  throttles: { ip: Throttle; user: Throttle } = { ip: ipThrottle, user: userThrottle },
): void {
  if (ip) throttles.ip.reset(ip);
  throttles.user.reset(userKey(username));
}
