import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api/errors';
import {
  PUBLIC_FILE_LIMIT,
  PUBLIC_LOOKUP_LIMIT,
  PUBLIC_STATUS_LIMIT,
  createPublicLimiters,
  createRateLimiter,
  enforcePublicLookupLimit,
} from '@/lib/api/rate-limit';

describe('createRateLimiter', () => {
  it('allows N hits per window and limits the next one', () => {
    let t = 1_000_000;
    const rl = createRateLimiter({ limit: 3, windowMs: 60_000, now: () => t });
    expect(rl.hit('a').allowed).toBe(true);
    expect(rl.hit('a').allowed).toBe(true);
    expect(rl.hit('a').allowed).toBe(true);
    const fourth = rl.hit('a');
    expect(fourth.allowed).toBe(false);
    expect(fourth.retryAfterSeconds).toBeGreaterThan(0);
    expect(fourth.retryAfterSeconds).toBeLessThanOrEqual(60);
    t += 30_000;
    expect(rl.hit('a').allowed).toBe(false);
  });

  it('allows again after the window', () => {
    let t = 0;
    const rl = createRateLimiter({ limit: 1, windowMs: 1000, now: () => t });
    expect(rl.hit('k').allowed).toBe(true);
    expect(rl.hit('k').allowed).toBe(false);
    t += 1001;
    expect(rl.hit('k').allowed).toBe(true);
  });

  it('keeps keys independent', () => {
    const rl = createRateLimiter({ limit: 1, windowMs: 1000, now: () => 0 });
    expect(rl.hit('a').allowed).toBe(true);
    expect(rl.hit('b').allowed).toBe(true);
    expect(rl.hit('a').allowed).toBe(false);
  });

  it('caps the number of tracked keys', () => {
    let t = 0;
    const rl = createRateLimiter({ limit: 1, windowMs: 1000, maxKeys: 5, now: () => t });
    for (let i = 0; i < 20; i++) rl.hit('k' + i);
    expect(rl.size()).toBeLessThanOrEqual(5);
    t += 5000;
    rl.hit('fresh');
    expect(rl.size()).toBe(1);
  });
});

describe('enforcePublicLookupLimit', () => {
  const req = (ip: string | undefined) =>
    new Request('http://localhost/api/internal/arrivals/x', {
      headers: ip ? { 'x-forwarded-for': ip } : {},
    });

  it('exports the budgets of the three buckets', () => {
    expect(PUBLIC_LOOKUP_LIMIT).toBe(120);
    expect(PUBLIC_STATUS_LIMIT).toBe(300);
    expect(PUBLIC_FILE_LIMIT).toBe(60);
  });

  it('throws 429 RATE_LIMITED with Retry-After when the bucket is spent, per IP and per window', () => {
    let t = 5_000_000;
    const limiters = createPublicLimiters(() => t);
    for (let i = 0; i < PUBLIC_FILE_LIMIT; i++) enforcePublicLookupLimit(req('10.0.0.1'), 'file', limiters, 1);
    let caught: unknown;
    try {
      enforcePublicLookupLimit(req('10.0.0.1'), 'file', limiters, 1);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const err = caught as ApiError;
    expect(err.status).toBe(429);
    expect(err.code).toBe('RATE_LIMITED');
    expect(Number(err.headers?.['Retry-After'])).toBeGreaterThan(0);

    // Another IP and the other buckets are untouched.
    expect(() => enforcePublicLookupLimit(req('10.0.0.2'), 'file', limiters, 1)).not.toThrow();
    expect(() => enforcePublicLookupLimit(req('10.0.0.1'), 'lookup', limiters, 1)).not.toThrow();
    expect(() => enforcePublicLookupLimit(req('10.0.0.1'), 'status', limiters, 1)).not.toThrow();

    t += 61_000;
    expect(() => enforcePublicLookupLimit(req('10.0.0.1'), 'file', limiters, 1)).not.toThrow();
  });

  it('counts nothing without a trusted client address', () => {
    const limiters = createPublicLimiters(() => 0);
    for (let i = 0; i < PUBLIC_FILE_LIMIT * 3; i++) {
      expect(() => enforcePublicLookupLimit(req(undefined), 'file', limiters, 1)).not.toThrow();
    }
  });
});
