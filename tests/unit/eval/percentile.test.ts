import { describe, expect, it } from 'vitest';
import { latencyStats, median, nfr01Verdict, percentile } from '@/lib/eval/percentile';

describe('percentile (nearest rank)', () => {
  it('returns null for an empty list', () => {
    expect(percentile([], 95)).toBeNull();
    expect(median([])).toBeNull();
  });

  it('uses the nearest rank', () => {
    const v = [15, 20, 35, 40, 50];
    expect(percentile(v, 0)).toBe(15);
    expect(percentile(v, 30)).toBe(20);
    expect(percentile(v, 40)).toBe(20);
    expect(percentile(v, 50)).toBe(35);
    expect(percentile(v, 100)).toBe(50);
  });

  it('p95 of 20 values is the 19th value', () => {
    const v = Array.from({ length: 20 }, (_, i) => (i + 1) * 1000);
    expect(percentile(v, 95)).toBe(19000);
  });

  it('does not depend on the input order and does not mutate it', () => {
    const v = [9, 1, 5];
    expect(percentile(v, 50)).toBe(5);
    expect(v).toEqual([9, 1, 5]);
  });

  it('rejects an out-of-range percentile', () => {
    expect(() => percentile([1], 101)).toThrow();
  });
});

describe('median', () => {
  it('takes the middle of an odd count and the mean of an even count', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('latencyStats and nfr01Verdict', () => {
  it('summarises and judges against 30 s and 60 s', () => {
    const ok = latencyStats([10000, 12000, 20000, 25000, 40000]);
    expect(ok).toEqual({ n: 5, median: 20000, p95: 40000 });
    expect(nfr01Verdict(ok)).toEqual({ median: true, p95: true });
    const slow = latencyStats([35000, 36000, 70000]);
    expect(nfr01Verdict(slow)).toEqual({ median: false, p95: false });
  });

  it('gives no verdict without data', () => {
    expect(nfr01Verdict(latencyStats([]))).toEqual({ median: null, p95: null });
  });
});
