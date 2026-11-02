import { describe, expect, it } from 'vitest';
import { classifyResponse, nextDelayMs } from '@/lib/client/upload';

describe('nextDelayMs', () => {
  const mid = () => 0.5; // no jitter

  it('follows 5 s, 15 s, 45 s, 135 s and then caps at 300 s (attempt = failures so far)', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map((a) => nextDelayMs(a, mid))).toEqual([
      5_000, 15_000, 45_000, 135_000, 300_000, 300_000, 300_000,
    ]);
  });

  it('applies +-20 % jitter from the injected random function', () => {
    expect(nextDelayMs(1, () => 0)).toBe(4_000);
    expect(nextDelayMs(1, () => 1)).toBe(6_000);
    expect(nextDelayMs(3, () => 0)).toBe(36_000);
    expect(nextDelayMs(3, () => 1)).toBe(54_000);
  });

  it('never exceeds 5 minutes, jitter included', () => {
    expect(nextDelayMs(5, () => 1)).toBe(300_000);
    expect(nextDelayMs(50, () => 1)).toBe(300_000);
  });

  it('treats attempt 0 like the first failure', () => {
    expect(nextDelayMs(0, mid)).toBe(5_000);
  });
});

describe('classifyResponse', () => {
  it('200 and 201 are sent', () => {
    expect(classifyResponse(200)).toBe('sent');
    expect(classifyResponse(201)).toBe('sent');
  });

  it('network errors, timeouts, 408, 429 and 5xx are retried', () => {
    for (const s of ['network', 408, 429, 500, 502, 503, 504] as const) {
      expect(classifyResponse(s)).toBe('retry');
    }
  });

  it('other 4xx are rejected', () => {
    for (const s of [400, 404, 411, 413, 415, 422] as const) {
      expect(classifyResponse(s)).toBe('rejected');
    }
  });

  it('unexpected non-error statuses are retried rather than marked sent', () => {
    expect(classifyResponse(204)).toBe('retry');
    expect(classifyResponse(302)).toBe('retry');
  });
});
