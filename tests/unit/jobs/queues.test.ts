import { describe, expect, it } from 'vitest';
import { EXTRACT_RETRY_LIMIT, extractQueueOptions } from '@/lib/jobs/queues';

describe('extractQueueOptions (D-03, Pitfall 1)', () => {
  it('derives 150 s expiry from the default 60 s timeout', () => {
    expect(extractQueueOptions(60_000).expireInSeconds).toBe(150);
  });

  it.each([5_000, 60_000, 90_500, 180_000])('expiry is at least 2 * timeout + 30 s for %i ms', (timeoutMs) => {
    const { expireInSeconds } = extractQueueOptions(timeoutMs);
    expect(expireInSeconds).toBeGreaterThanOrEqual(2 * (timeoutMs / 1000) + 30);
  });

  it('gives 390 s for the 180 s maximum', () => {
    expect(extractQueueOptions(180_000).expireInSeconds).toBe(390);
  });

  it('spaces the retry with a delay and backoff and keeps the retry limit', () => {
    const o = extractQueueOptions(60_000);
    expect(o.retryLimit).toBe(EXTRACT_RETRY_LIMIT);
    expect(o.retryDelay).toBe(45);
    expect(o.retryBackoff).toBe(true);
  });
});
