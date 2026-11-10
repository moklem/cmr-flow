import { describe, expect, it } from 'vitest';
import {
  assertExpectations,
  buildFixture,
  checkBudget,
  EXPECTATIONS,
  fixtureFileName,
  formatFixture,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
} from '@/scripts/record-routes';
import { fixtureKey, routeFixtureSchema } from '@/lib/route/fixtures';
import type { ProviderRoute } from '@/lib/route/provider-types';

// Long wiggly polyline: many vertices on a nearly straight east-west line, so simplification keeps few.
function longRoute(ferry: boolean, ferryKm: number): ProviderRoute {
  const geometry: [number, number][] = [];
  for (let i = 0; i <= 5000; i++) {
    geometry.push([6 + i * 0.001, 51 + 0.05 * Math.sin(i / 300) + (i % 2 === 0 ? 0 : 0.000004)]);
  }
  return {
    distanceKm: 349.2,
    durationH: 5.5,
    ferry,
    ferryKm,
    geometry,
    from: { lat: 51, lon: 6 },
    to: { lat: 51, lon: 11 },
    provider: 'ors',
  };
}

const meta = {
  key: 'duisburg|de>lille|fr',
  orderIds: ['DSV-RD-2026-100008'],
  recordedAt: '2026-11-10',
  fromLabel: 'Duisburg, DE',
  toLabel: 'Lille, FR',
};

const ok = {
  distanceKm: 300,
  ferry: false,
  transit: ['NL', 'BE'],
  startCountry: 'DE',
  endCountry: 'FR',
};

describe('buildFixture', () => {
  it('simplifies, rounds to 5 decimals and passes the fixture schema', () => {
    const route = longRoute(false, 0);
    const fx = buildFixture(route, meta);
    expect(routeFixtureSchema.safeParse(fx).success).toBe(true);
    expect(fx.geometry.coordinates.length).toBeLessThan(route.geometry.length / 5);
    for (const [lon, lat] of fx.geometry.coordinates) {
      expect(Math.abs(lon * 1e5 - Math.round(lon * 1e5))).toBeLessThan(1e-6);
      expect(Math.abs(lat * 1e5 - Math.round(lat * 1e5))).toBeLessThan(1e-6);
    }
    expect(fx.orderIds).toEqual(['DSV-RD-2026-100008']);
    expect(fx.provider).toBe('ors');
  });

  it('keeps ferry and ferryKm exactly as computed from the full response', () => {
    const fx = buildFixture(longRoute(true, 41.7), { ...meta, key: 'rotterdam|nl>leeds|gb' });
    expect(fx.ferry).toBe(true);
    expect(fx.ferryKm).toBe(41.7);
    const none = buildFixture(longRoute(false, 0), meta);
    expect(none.ferry).toBe(false);
    expect(none.ferryKm).toBe(0);
  });

  it('formats with LF, one coordinate pair per line and a trailing newline', () => {
    const text = formatFixture(buildFixture(longRoute(false, 0), meta));
    expect(text.endsWith('\n')).toBe(true);
    expect(text).not.toContain('\r');
    expect(text).toMatch(/\n {6}\[\d+\.\d+, \d+\.\d+\]/);
    expect(routeFixtureSchema.safeParse(JSON.parse(text)).success).toBe(true);
  });

  it('stays far below the per-file budget for a long route', () => {
    expect(Buffer.byteLength(formatFixture(buildFixture(longRoute(false, 0), meta)))).toBeLessThan(MAX_FILE_BYTES);
  });
});

describe('assertExpectations', () => {
  it('passes Duisburg to Lille when BE is a transit country', () => {
    expect(assertExpectations(['DSV-RD-2026-100008'], ok)).toEqual([]);
  });

  it('fails Duisburg to Lille without BE transit with a clear message', () => {
    const failures = assertExpectations(['DSV-RD-2026-100008'], { ...ok, transit: ['NL'] });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain('BE');
    expect(failures[0]).toContain('100008');
  });

  it('fails Rotterdam to Leeds without the ferry flag and passes with it', () => {
    const base = { distanceKm: 900, ferry: false, transit: ['BE', 'FR'], startCountry: 'NL', endCountry: 'GB' };
    expect(assertExpectations(['DSV-RD-2026-100003'], base)[0]).toContain('ferry');
    expect(assertExpectations(['DSV-RD-2026-100003'], { ...base, ferry: true })).toEqual([]);
  });

  it('checks only declared countries and a plausible distance for the other orders', () => {
    const base = { distanceKm: 600, ferry: false, transit: ['CZ'], startCountry: 'DE', endCountry: 'PL' };
    expect(assertExpectations(['DSV-RD-2026-100002'], base)).toEqual([]);
    expect(assertExpectations(['DSV-RD-2026-100002'], { ...base, endCountry: 'CZ' })[0]).toContain('ends in CZ');
    expect(assertExpectations(['DSV-RD-2026-100002'], { ...base, distanceKm: 5 })[0]).toContain('plausible');
    // coastal sliver: a null endpoint country is tolerated
    expect(assertExpectations(['DSV-RD-2026-100002'], { ...base, endCountry: null })).toEqual([]);
  });

  it('merges the expectations of orders sharing one pair and rejects unknown ids', () => {
    const rs = { distanceKm: 380, ferry: false, transit: [], startCountry: 'HU', endCountry: 'RS' };
    expect(assertExpectations(['DSV-RD-2026-100006', 'DSV-RD-2026-100007'], rs)).toEqual([]);
    expect(assertExpectations(['DSV-RD-2026-999999'], rs)[0]).toContain('no expectation');
  });

  it('defines an expectation for all ten seeded orders', () => {
    expect(Object.keys(EXPECTATIONS)).toHaveLength(10);
  });
});

describe('file names and budget', () => {
  it('derives a Windows-safe file name from the key', () => {
    const key = fixtureKey({ city: 'Duisburg', countryIso2: 'DE' }, { city: 'Zürich', countryIso2: 'CH' });
    const name = fixtureFileName(key);
    expect(name).toMatch(/^[a-z0-9_-]+\.json$/);
    expect(name).toContain('duisburg');
  });

  it('flags an oversized file and an oversized folder, passes an empty list', () => {
    expect(checkBudget([])).toEqual([]);
    expect(checkBudget([{ name: 'a.json', bytes: 1000 }])).toEqual([]);
    expect(checkBudget([{ name: 'big.json', bytes: MAX_FILE_BYTES + 1 }])[0]).toContain('big.json');
    const many = Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.json`, bytes: 140 * 1024 }));
    const out = checkBudget(many);
    expect(out.some((m) => m.includes('total'))).toBe(true);
    expect(MAX_TOTAL_BYTES).toBe(1.5 * 1024 * 1024);
  });
});
