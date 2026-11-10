import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRateLimiter } from '@/lib/api/rate-limit';
import { buildBorderIndex, type BorderCollection } from '@/lib/route/borders';
import { memoryRouteStore, routeKey } from '@/lib/route/cache';
import { fixtureKey, fixtureProvider, loadFixtures, routeFixtureSchema, type RouteFixture } from '@/lib/route/fixtures';
import { NoRoute, ProviderUnavailable } from '@/lib/route/ors';
import type { ProviderRoute } from '@/lib/route/provider-types';
import { defaultChain, orsProvider, runChain, type RouteProvider } from '@/lib/route/providers';

const place = (city: string, countryIso2: string) => ({ city, countryIso2 });
const req = { from: place('Antwerp', 'BE'), to: place('Nuremberg', 'DE') };

const route = (over: Partial<ProviderRoute> = {}): ProviderRoute => ({
  distanceKm: 10,
  durationH: 1,
  ferry: false,
  ferryKm: 0,
  geometry: [
    [4, 51],
    [5, 51],
  ],
  from: { lat: 51, lon: 4 },
  to: { lat: 51, lon: 5 },
  provider: 'ors',
  ...over,
});

const fake = (name: 'ors' | 'fixture', fn: () => Promise<ProviderRoute | null>): RouteProvider => ({
  name,
  route: fn,
});

describe('runChain', () => {
  it('returns the first route and its provider name', async () => {
    const second = vi.fn(async () => route({ provider: 'fixture' }));
    const res = await runChain([fake('ors', async () => route()), fake('fixture', second)], req);
    expect(res?.provider).toBe('ors');
    expect(second).not.toHaveBeenCalled();
  });

  it('moves on after ProviderUnavailable, NoRoute, null and an unexpected error', async () => {
    const failing: RouteProvider[] = [
      fake('ors', async () => {
        throw new ProviderUnavailable('timeout');
      }),
      fake('ors', async () => {
        throw new NoRoute();
      }),
      fake('ors', async () => null),
      fake('ors', async () => {
        throw new Error('boom');
      }),
    ];
    const res = await runChain([...failing, fake('fixture', async () => route({ provider: 'fixture' }))], req);
    expect(res?.provider).toBe('fixture');
  });

  it('is null when no provider is left', async () => {
    expect(await runChain([], req)).toBeNull();
    expect(
      await runChain(
        [
          fake('ors', async () => {
            throw new ProviderUnavailable('network');
          }),
        ],
        req,
      ),
    ).toBeNull();
  });
});

describe('fixtureProvider', () => {
  const fx: RouteFixture = routeFixtureSchema.parse({
    schema: 1,
    key: 'antwerp|be>nuremberg|de',
    orderIds: ['DSV-RD-2026-100001'],
    provider: 'synthetic',
    profile: 'driving-hgv',
    recordedAt: '2026-11-10',
    from: { lat: 51.2, lon: 4.4, label: 'Antwerp' },
    to: { lat: 49.4, lon: 11.1, label: 'Nuremberg' },
    distanceKm: 640.1,
    durationH: 7.9,
    ferry: true,
    ferryKm: 12.5,
    geometry: {
      type: 'LineString',
      coordinates: [
        [4.4, 51.2],
        [11.1, 49.4],
      ],
    },
  });
  const provider = fixtureProvider(new Map([[fx.key, fx]]));

  it('matches by normalised city and country without geocoding', async () => {
    const res = await provider.route({ from: place('ANTWERP', 'be'), to: place('Nürnberg ', 'DE') });
    expect(res).toBeNull(); // Nuremberg is spelled differently: no guess
    const hit = await provider.route({ from: place(' Antwerp ', 'BE'), to: place('Nuremberg', 'DE') });
    expect(hit).toMatchObject({
      provider: 'fixture',
      ferry: true,
      ferryKm: 12.5,
      distanceKm: 640.1,
      from: { lat: 51.2, lon: 4.4 },
      to: { lat: 49.4, lon: 11.1 },
    });
  });

  it('builds the key from city and ISO2 only', () => {
    expect(fixtureKey({ ...place('Zürich', 'CH'), address: 'x' }, place('Poznań', 'PL'))).toBe('zurich|ch>poznan|pl');
  });
});

describe('loadFixtures', () => {
  it('returns an empty map for a missing directory', () => {
    expect(loadFixtures(path.join(os.tmpdir(), 'does-not-exist-route-fixtures-xyz')).size).toBe(0);
  });

  it('throws with the file name for an invalid fixture', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'route-fx-'));
    try {
      writeFileSync(path.join(dir, 'broken.json'), JSON.stringify({ schema: 1 }));
      expect(() => loadFixtures(dir)).toThrow(/broken\.json/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('defaultChain', () => {
  const store = memoryRouteStore();
  const index = buildBorderIndex({ type: 'FeatureCollection', features: [] });

  it('builds ORS before the fixture provider, and ORS only with a key', () => {
    expect(defaultChain({ apiKey: 'k', store, index, fixtures: new Map() }).map((p) => p.name)).toEqual(['ors', 'fixture']);
    expect(defaultChain({ apiKey: undefined, store, index, fixtures: new Map() }).map((p) => p.name)).toEqual(['fixture']);
    expect(defaultChain({ apiKey: '', store, index, fixtures: new Map() }).map((p) => p.name)).toEqual(['fixture']);
  });
});

describe('orsProvider', () => {
  const square = (x0: number, x1: number, y0: number, y1: number) => [
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
      [x0, y0],
    ],
  ];
  const fc: BorderCollection = {
    type: 'FeatureCollection',
    features: [{ properties: { ISO_A2_EH: 'BE' }, geometry: { type: 'Polygon', coordinates: square(2, 6, 49.5, 51.5) } }],
  };
  const index = buildBorderIndex(fc);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  // 600 nearly collinear vertices (noise far below the simplification tolerance).
  const dense = Array.from({ length: 600 }, (_, i) => {
    const t = i / 599;
    return [4.4 + 0.6 * t, 51.2 - 0.3 * t + (i % 2 === 0 ? 0.00001 : 0)];
  });
  const directionsBody = {
    features: [
      {
        geometry: { type: 'LineString', coordinates: dense },
        properties: {
          summary: { distance: 52000, duration: 3600 },
          extras: { waycategory: { values: [[0, 599, 9]] } },
        },
      },
    ],
  };
  const pt = (lon: number, lat: number) => ({
    features: [{ geometry: { coordinates: [lon, lat] }, properties: { confidence: 0.9, layer: 'locality' } }],
  });

  function setup(directions: () => Response = () => json(directionsBody)) {
    let geocodes = 0;
    const calls = { geocode: 0, directions: 0 };
    const stub = vi.fn(async (url: URL | string) => {
      if (String(url).includes('geocode')) {
        calls.geocode += 1;
        geocodes += 1;
        return geocodes % 2 === 1 ? json(pt(4.4, 51.2)) : json(pt(5.0, 50.9));
      }
      calls.directions += 1;
      return directions();
    });
    const store = memoryRouteStore();
    const provider = orsProvider({
      apiKey: 'k',
      store,
      index,
      fetch: stub as unknown as typeof fetch,
      limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }),
    });
    return { provider, store, calls };
  }

  const from = { city: 'Antwerp', countryIso2: 'BE' };
  const to = { city: 'Leuven', countryIso2: 'BE' };

  it('stores the simplified geometry with the ferry flag from the full response, then serves from the cache', async () => {
    const { provider, store, calls } = setup();
    const first = await provider.route({ from, to });
    expect(first?.geometry).toHaveLength(600); // fresh result keeps the full geometry
    expect(first?.ferry).toBe(true);
    expect(first?.geocodeQuality).toBe('locality');
    expect(calls.directions).toBe(1);

    const stored = await store.getRoute(routeKey({ lat: 51.2, lon: 4.4 }, { lat: 50.9, lon: 5.0 }));
    expect(stored).not.toBeNull();
    expect(stored!.geometry.length).toBeLessThan(20);
    expect(stored!.ferry).toBe(true);
    expect(stored!.ferryKm).toBeGreaterThan(0);

    const second = await provider.route({ from, to });
    expect(calls.directions).toBe(1); // no second directions call
    expect(second).toMatchObject({ ferry: true, distanceKm: 52, provider: 'ors' });
    expect(second!.geometry.length).toBeLessThan(20);
  });

  it('returns null when a geocode is rejected', async () => {
    const stub = vi.fn(async () => json({ features: [] }));
    const provider = orsProvider({
      apiKey: 'k',
      store: memoryRouteStore(),
      index,
      fetch: stub as unknown as typeof fetch,
      limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }),
    });
    expect(await provider.route({ from, to })).toBeNull();
  });

  it('never stores a route after a provider error', async () => {
    const { provider, store } = setup(() => json({ error: 'x' }, 503));
    await expect(provider.route({ from, to })).rejects.toBeInstanceOf(ProviderUnavailable);
    expect(await store.getRoute(routeKey({ lat: 51.2, lon: 4.4 }, { lat: 50.9, lon: 5.0 }))).toBeNull();
  });
});
