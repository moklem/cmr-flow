import { describe, expect, it } from 'vitest';
import { MAX_ATTEMPTS, nextDelayS, RETRY_SCHEDULE_S } from '@/lib/webhooks/schedule';

describe('webhook retry schedule (D-14)', () => {
  it('is 60, 120, 240, 480, 960, 1920 seconds with 7 attempts in total', () => {
    expect([...RETRY_SCHEDULE_S]).toEqual([60, 120, 240, 480, 960, 1920]);
    expect(MAX_ATTEMPTS).toBe(7);
  });

  it('nextDelayS maps the failed attempt to its delay and ends after attempt 7', () => {
    expect(nextDelayS(1)).toBe(60);
    expect(nextDelayS(2)).toBe(120);
    expect(nextDelayS(6)).toBe(1920);
    expect(nextDelayS(7)).toBeNull();
    expect(nextDelayS(8)).toBeNull();
    expect(nextDelayS(0)).toBeNull();
  });
});
