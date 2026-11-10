import { describe, expect, it, vi } from 'vitest';
import { buildBorderIndex, type BorderCollection } from '@/lib/route/borders';
import { memoryRouteStore } from '@/lib/route/cache';
import { checkRoute, type CheckDeps, type CheckRouteInput } from '@/lib/route/check';
import type { ProviderRoute } from '@/lib/route/provider-types';
import type { RouteProvider } from '@/lib/route/providers';
import { routeCheckResultSchema } from '@/lib/route/schema';
import type { RulesData } from '@/lib/route/types';

// Hand-built, fixed data: no network, no database, no files (D-21).
const strip = (x0: number, x1: number) => [
  [
    [x0, 50],
    [x1, 50],
    [x1, 52],
    [x0, 52],
    [x0, 50],
  ],
];
const borders: BorderCollection = {
  type: 'FeatureCollection',
  features: [
    { properties: { ISO_A2_EH: 'NL' }, geometry: { type: 'Polygon', coordinates: strip(2, 4) } },
    { properties: { ISO_A2_EH: 'BE' }, geometry: { type: 'Polygon', coordinates: strip(4, 6) } },
    { properties: { ISO_A2_EH: 'DE' }, geometry: { type: 'Polygon', coordinates: strip(6, 8) } },
  ],
};

const rules: RulesData = {
  parties: [
    { iso2: 'NL', inForceDate: '2011-06-05' },
    { iso2: 'DE', inForceDate: '2022-04-05' },
  ],
  euMembers: ['NL', 'BE', 'DE'],
  euTransitOk: true,
  checkedOn: { parties: '2026-10-30', euMembers: '2026-11-02', rules: '2026-11-02' },
  rulesVersion: 'test.1',
  staleAfterDays: 90,
  eftiFrom: '2027-07-09',
  today: '2026-11-10',
  evaluatedAt: '2026-11-10T08:00:00.000Z',
  knownCountries: new Set(['NL', 'BE', 'DE', 'CH']),
  sources: [],
};

const route = (over: Partial<ProviderRoute> = {}): ProviderRoute => ({
  distanceKm: 420.5,
  durationH: 5.5,
  ferryKm: 0,
  geometry: [
    [2.5, 51],
    [7.5, 51],
  ],
  from: { lat: 51, lon: 2.5 },
  to: { lat: 51, lon: 7.5 },
  provider: 'ors',
  geocodeQuality: 'street',
  ...over,
});

const provider = (r: ProviderRoute | null, name: 'ors' | 'fixture' = 'ors'): RouteProvider => ({
  name,
  route: vi.fn(async () => r),
});

function deps(providers: RouteProvider[]): CheckDeps {
  return { providers, store: memoryRouteStore(), borders: buildBorderIndex(borders), rules };
}

const input = (over: Partial<CheckRouteInput> = {}): CheckRouteInput => ({
  takingOver: { city: 'Amsterdam', countryIso2: 'NL' },
  delivery: { city: 'Berlin', countryIso2: 'DE' },
  transportDate: '2026-11-16',
  dangerousGoods: false,
  consigneeAcceptsDigital: true,
  source: 'order',
  ...over,
});

describe('checkRoute with a provider route', () => {
  it('derives transit from the polygons, excludes declared start and end, sets quality and provider', async () => {
    const res = await checkRoute(input(), deps([provider(route({ ferry: false }))]));
    expect(res.countries.start).toBe('NL');
    expect(res.countries.end).toBe('DE');
    expect(res.countries.transit.map((t) => t.iso2)).toEqual(['BE']);
    expect(res.countries.transit[0]!.km).toBeGreaterThan(100);
    expect(res.countries.ferry).toBe(false);
    expect(res.route).toMatchObject({
      quality: 'routed',
      provider: 'ors',
      distanceKm: 420.5,
      durationH: 5.5,
      overridden: false,
      geocodeQuality: 'street',
    });
    expect(res.route.ferryInferred).toBeUndefined();
    expect(res.input).toEqual({ source: 'order' });
    expect(routeCheckResultSchema.safeParse(res).success).toBe(true);
  });

  it('takes the ferry flag from the provider when it is a boolean', async () => {
    const yes = await checkRoute(input(), deps([provider(route({ ferry: true }))]));
    expect(yes.countries.ferry).toBe(true);
    expect(yes.route.ferryInferred).toBeUndefined();
  });

  it('infers the ferry from a long sea run only when the provider gave no flag', async () => {
    // lon 8..9.5 is outside every polygon: a sea run of about 100 km between DE and nothing.
    const withGap = route({
      geometry: [
        [2.5, 51],
        [7.5, 51],
        [9.5, 51],
      ],
    });
    const res = await checkRoute(input(), deps([provider(withGap)]));
    expect(res.countries.ferry).toBe(true);
    expect(res.route.ferryInferred).toBe(true);
    const explicit = await checkRoute(input(), deps([provider({ ...withGap, ferry: false })]));
    expect(explicit.countries.ferry).toBe(false);
  });

  it('never carries geometry on the result and records the call source', async () => {
    const res = await checkRoute(input({ source: 'cmr' }), deps([provider(route({ ferry: false }))]));
    expect(JSON.stringify(res)).not.toContain('geometry');
    expect(res).not.toHaveProperty('geometry');
    expect(res.input).toEqual({ source: 'cmr' });
  });

  it('records the fixture provider', async () => {
    const res = await checkRoute(input(), deps([provider(route({ ferry: false, provider: 'fixture' }), 'fixture')]));
    expect(res.route.provider).toBe('fixture');
  });
});

describe('checkRoute without a route', () => {
  it('falls back to countries_only with a verdict from the endpoints', async () => {
    const res = await checkRoute(
      input({ takingOver: { city: 'Antwerp', countryIso2: 'BE' }, delivery: { city: 'Nuremberg', countryIso2: 'DE' } }),
      deps([provider(null), provider(null, 'fixture')]),
    );
    expect(res.route).toMatchObject({ quality: 'countries_only', provider: 'none', distanceKm: null, durationH: null });
    expect(res.countries.transit).toEqual([]);
    expect(res.verdict).toBe('PRINT_REQUIRED');
  });

  it('works with no provider at all', async () => {
    const res = await checkRoute(input(), deps([]));
    expect(res.route.quality).toBe('countries_only');
    expect(res.verdict).toBe('DIGITAL_OK');
  });
});

describe('transit override', () => {
  it('replaces the computed list, keeps known km, null otherwise, upper-cases and de-duplicates', async () => {
    const res = await checkRoute(
      input({ transitOverride: ['be', 'BE', 'ch'] }),
      deps([provider(route({ ferry: false }))]),
    );
    expect(res.countries.transit.map((t) => t.iso2)).toEqual(['BE', 'CH']);
    expect(res.countries.transit[0]!.km).toBeGreaterThan(100);
    expect(res.countries.transit[1]!.km).toBeNull();
    expect(res.route.overridden).toBe(true);
    expect(res.countries.start).toBe('NL');
    expect(res.countries.end).toBe('DE');
  });

  it('an empty override removes all computed transit; start and end codes in it are ignored', async () => {
    const none = await checkRoute(input({ transitOverride: [] }), deps([provider(route({ ferry: false }))]));
    expect(none.countries.transit).toEqual([]);
    expect(none.route.overridden).toBe(true);
    const same = await checkRoute(input({ transitOverride: ['NL', 'DE'] }), deps([provider(route({ ferry: false }))]));
    expect(same.countries.transit).toEqual([]);
    expect(same.countries.start).toBe('NL');
    expect(same.countries.end).toBe('DE');
  });

  it('also works without a route and rejects malformed codes', async () => {
    const res = await checkRoute(input({ transitOverride: ['CH'] }), deps([]));
    expect(res.countries.transit).toEqual([{ iso2: 'CH', km: null }]);
    expect(res.route).toMatchObject({ quality: 'countries_only', overridden: true });
    await expect(checkRoute(input({ transitOverride: ['CHE'] }), deps([]))).rejects.toThrow();
  });
});
