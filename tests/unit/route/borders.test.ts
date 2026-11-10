import { describe, expect, it } from 'vitest';
import { loadEcmrParties, loadEuMembers } from '@/lib/data/loaders';
import {
  buildBorderIndex,
  countryAt,
  loadBorderIndex,
  segmentRoute,
  type BorderCollection,
} from '@/lib/route/borders';

// Hand-built geometry around the equator: no network, no fixtures (D-21).
const KM_PER_DEG = (Math.PI / 180) * 6371.0088;

const square = (x0: number, x1: number, y0 = -1, y1 = 1): number[][][] => [
  [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ],
];

const poly = (iso: string, ...polys: number[][][][]) => ({
  properties: { ISO_A2_EH: iso },
  geometry:
    polys.length === 1
      ? { type: 'Polygon', coordinates: polys[0]! }
      : { type: 'MultiPolygon', coordinates: polys },
});

const fc = (...features: ReturnType<typeof poly>[]): BorderCollection => ({
  type: 'FeatureCollection',
  features,
});

describe('buildBorderIndex', () => {
  it('creates one record per polygon part with its own bbox and drops -99', () => {
    const index = buildBorderIndex(
      fc(
        poly('FR', square(0, 1), square(100, 101, 10, 11)),
        poly('XX', square(5, 6)),
        { properties: { ISO_A2_EH: '-99' }, geometry: { type: 'Polygon', coordinates: square(20, 21) } },
      ),
    );
    const fr = index.byIso.get('FR')!;
    expect(fr).toHaveLength(2);
    expect(fr[0]!.bbox).toEqual([0, -1, 1, 1]);
    expect(fr[1]!.bbox).toEqual([100, 10, 101, 11]);
    expect(index.parts).toHaveLength(3);
    expect(index.byIso.has('-99')).toBe(false);
  });
});

describe('countryAt', () => {
  const index = buildBorderIndex(fc(poly('AA', square(0, 2)), poly('BB', square(1, 3))));

  it('returns null at sea', () => {
    expect(countryAt(index, 10, 0)).toBeNull();
  });

  it('tries the previous country first in overlapping areas', () => {
    expect(countryAt(index, 1.5, 0)).toBe('AA');
    expect(countryAt(index, 1.5, 0, 'BB')).toBe('BB');
    expect(countryAt(index, 1.5, 0, 'AA')).toBe('AA');
  });

  it('falls back to a full scan when the previous country no longer matches', () => {
    expect(countryAt(index, 2.5, 0, 'AA')).toBe('BB');
  });
});

describe('segmentRoute on hand-built geometry', () => {
  it('absorbs a short coastal null run at the start (no seaKm)', () => {
    // Polygon starts 0.5 km inside the first sample: sample 0 is outside, sample 1 km is inside.
    const index = buildBorderIndex(fc(poly('AA', square(0.5 / KM_PER_DEG, 20 / KM_PER_DEG))));
    const r = segmentRoute([[0, 0], [10 / KM_PER_DEG, 0]], index, { startIso2: 'AA', endIso2: 'AA' });
    expect(r.seaKm).toBe(0);
    expect(r.segments).toHaveLength(1);
    expect(r.segments[0]!.iso2).toBe('AA');
    expect(r.ferryInferred).toBe(false);
    expect(r.transit).toEqual([]);
  });

  it('reports a 21 km gap as seaKm, infers a ferry hint and never lists the gap as transit', () => {
    const gapStart = 1;
    const gapEnd = gapStart + 21 / KM_PER_DEG;
    const index = buildBorderIndex(fc(poly('AA', square(0, gapStart)), poly('BB', square(gapEnd, 3))));
    const r = segmentRoute([[0.5, 0], [2, 0]], index, { startIso2: 'AA', endIso2: 'BB' });
    expect(r.seaKm).toBeGreaterThan(20);
    expect(r.seaKm).toBeLessThan(22.5);
    expect(r.longestSeaRunKm).toBe(r.seaKm);
    expect(r.ferryInferred).toBe(true);
    expect(r.transit).toEqual([]);
    expect(r.segments.map((s) => s.iso2)).toEqual(['AA', null, 'BB']);
  });

  it('does not infer a ferry for a 6 km sea gap', () => {
    const gapEnd = 1 + 6 / KM_PER_DEG;
    const index = buildBorderIndex(fc(poly('AA', square(0, 1)), poly('BB', square(gapEnd, 3))));
    const r = segmentRoute([[0.5, 0], [2, 0]], index, { startIso2: 'AA', endIso2: 'BB' });
    expect(r.seaKm).toBeGreaterThan(5);
    expect(r.ferryInferred).toBe(false);
  });

  it('keeps first-appearance order and sums km over repeated visits (HU, SK, HU style)', () => {
    const index = buildBorderIndex(
      fc(poly('HU', square(0, 1), square(2, 3)), poly('SK', square(1, 2)), poly('XX', square(-1, 0)), poly('YY', square(3, 4))),
    );
    const r = segmentRoute([[-0.5, 0], [3.5, 0]], index, { startIso2: 'XX', endIso2: 'YY' });
    expect(r.transit.map((t) => t.iso2)).toEqual(['HU', 'SK']);
    const hu = r.transit[0]!.km;
    const sk = r.transit[1]!.km;
    expect(hu).toBeGreaterThan(2 * 111 - 3);
    expect(hu).toBeLessThan(2 * 111 + 3);
    expect(sk).toBeGreaterThan(108);
    expect(sk).toBeLessThan(114);
  });

  it('excludes a sliver shorter than 2 km from transit but a longer one is kept', () => {
    const index = buildBorderIndex(
      fc(
        poly('AA', square(0, 1)),
        poly('SL', square(1, 1 + 1 / KM_PER_DEG)),
        poly('BB', square(1 + 1 / KM_PER_DEG, 3)),
      ),
    );
    const r = segmentRoute([[0.5, 0], [2, 0]], index, { startIso2: 'AA', endIso2: 'BB' });
    expect(r.transit).toEqual([]);
    const index2 = buildBorderIndex(
      fc(
        poly('AA', square(0, 1)),
        poly('SL', square(1, 1 + 5 / KM_PER_DEG)),
        poly('BB', square(1 + 5 / KM_PER_DEG, 3)),
      ),
    );
    const r2 = segmentRoute([[0.5, 0], [2, 0]], index2, { startIso2: 'AA', endIso2: 'BB' });
    expect(r2.transit.map((t) => t.iso2)).toEqual(['SL']);
  });

  it('returns an empty result for an empty polyline', () => {
    const r = segmentRoute([], buildBorderIndex(fc()), { startIso2: 'AA', endIso2: 'BB' });
    expect(r).toMatchObject({ segments: [], transit: [], seaKm: 0, totalKm: 0, ferryInferred: false });
  });
});

describe('segmentRoute on the real Natural Earth file', () => {
  it('loads lazily, once, and quickly', () => {
    const t0 = performance.now();
    const index = loadBorderIndex();
    expect(loadBorderIndex()).toBe(index);
    expect(index.parts.length).toBeGreaterThan(1000);
    expect(performance.now() - t0).toBeLessThan(4000);
  });

  it('Duisburg to Lille crosses BE (and NL) for at least 2 km and not the declared DE or FR', () => {
    const index = loadBorderIndex();
    const t0 = performance.now();
    const r = segmentRoute(
      [
        [6.76, 51.43], // Duisburg
        [5.69, 50.85], // Maastricht
        [4.35, 50.85], // Brussels
        [3.06, 50.63], // Lille
      ],
      index,
      { startIso2: 'DE', endIso2: 'FR' },
    );
    expect(performance.now() - t0).toBeLessThan(2000);
    const be = r.transit.find((t) => t.iso2 === 'BE');
    expect(be).toBeDefined();
    expect(be!.km).toBeGreaterThanOrEqual(2);
    expect(r.transit.map((t) => t.iso2)).not.toContain('DE');
    expect(r.transit.map((t) => t.iso2)).not.toContain('FR');
    expect(r.transit.map((t) => t.iso2)).toEqual(['NL', 'BE']);
    expect(r.ferryInferred).toBe(false);
    expect(r.totalKm).toBeGreaterThan(250);
  });

  it('every country of the rules data is present in the index (no -99 for rule countries)', () => {
    const index = loadBorderIndex();
    const codes = [...loadEcmrParties().parties.map((p) => p.iso2), ...loadEuMembers().members.map((m) => m.iso2)];
    const missing = codes.filter((c) => !index.byIso.has(c));
    expect(missing).toEqual([]);
  });
});
