import { describe, expect, it } from 'vitest';
import { clientIp, createRateLimiter } from '@/lib/api/rate-limit';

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

describe('clientIp', () => {
  it('takes the first forwarded hop', () => {
    const r = new Request('http://x/', { headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' } });
    expect(clientIp(r)).toBe('203.0.113.7');
    expect(clientIp(new Request('http://x/'))).toBeUndefined();
  });
});
