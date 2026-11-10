import { describe, expect, it } from 'vitest';
import { haversineKm, sampleRoute } from '@/lib/route/sampler';

// 1 degree of latitude at the equator = 111.19 km. A line along the equator is easy to reason about.
const KM_PER_DEG = (Math.PI / 180) * 6371.0088;

describe('haversineKm', () => {
  it('is about 111.19 km per degree of longitude at the equator', () => {
    expect(haversineKm([0, 0], [1, 0])).toBeCloseTo(111.19, 1);
  });

  it('is zero for identical points and symmetric', () => {
    expect(haversineKm([5, 50], [5, 50])).toBe(0);
    expect(haversineKm([4.35, 50.85], [6.76, 51.43])).toBeCloseTo(haversineKm([6.76, 51.43], [4.35, 50.85]), 9);
  });
});

describe('sampleRoute', () => {
  it('returns [] for an empty polyline', () => {
    expect(sampleRoute([])).toEqual([]);
  });

  it('returns a single point for a single coordinate', () => {
    expect(sampleRoute([[3, 4]])).toEqual([{ km: 0, p: [3, 4] }]);
  });

  it('samples a 10 km line at 1 km: 11 points, km 0..10, ending on the last coordinate', () => {
    const end: [number, number] = [10 / KM_PER_DEG, 0];
    const s = sampleRoute([[0, 0], end], 1);
    expect(s).toHaveLength(11);
    expect(s.map((x) => Math.round(x.km * 1000) / 1000).slice(0, 10)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(s[10]!.p).toEqual(end);
    expect(s[10]!.km).toBeCloseTo(10, 2);
    expect(s[5]!.p[0]).toBeCloseTo(5 / KM_PER_DEG, 6);
  });

  it('skips zero-length segments', () => {
    const s = sampleRoute([[0, 0], [0, 0], [0, 0], [3 / KM_PER_DEG, 0]], 1);
    expect(s.map((x) => Math.floor(x.km + 1e-9))).toEqual([0, 1, 2, 3]);
  });

  it('keeps a continuous step across vertices and always appends the last coordinate', () => {
    const a: [number, number] = [0, 0];
    const b: [number, number] = [2.5 / KM_PER_DEG, 0];
    const c: [number, number] = [2.5 / KM_PER_DEG, 2.2 / KM_PER_DEG];
    const s = sampleRoute([a, b, c], 1);
    // 4.7 km total: samples at 0,1,2,3,4 and the last coordinate at 4.7
    expect(s).toHaveLength(6);
    expect(s[3]!.km).toBe(3);
    expect(s[5]!.km).toBeCloseTo(4.7, 2);
    expect(s[5]!.p).toEqual(c);
    // sample 3 km lies on the second leg, 0.5 km after the vertex
    expect(s[3]!.p[0]).toBeCloseTo(b[0], 9);
    expect(s[3]!.p[1]).toBeCloseTo(0.5 / KM_PER_DEG, 5);
  });

  it('handles a dense 25,000-vertex route in well under a second (T-02-07)', () => {
    const coords: [number, number][] = [];
    for (let i = 0; i < 25_000; i++) coords.push([6 + i * 0.0005, 50 + Math.sin(i / 500) * 0.2]);
    const t0 = performance.now();
    const s = sampleRoute(coords, 1);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(s.length).toBeGreaterThan(500);
  });
});
