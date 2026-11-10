import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRateLimiter } from '@/lib/api/rate-limit';
import { buildBorderIndex, type BorderCollection } from '@/lib/route/borders';
import { memoryRouteStore } from '@/lib/route/cache';
import { acceptGeocode, geocodePlace } from '@/lib/route/geocode';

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
  features: [
    { properties: { ISO_A2_EH: 'BE' }, geometry: { type: 'Polygon', coordinates: square(2, 6, 49.5, 51.5) } },
    { properties: { ISO_A2_EH: 'DE' }, geometry: { type: 'Polygon', coordinates: square(6, 15, 47, 55) } },
  ],
};
const index = buildBorderIndex(fc);

function sample(name: string): unknown {
  return JSON.parse(readFileSync(path.join(process.cwd(), 'tests/fixtures/ors', name), 'utf8'));
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const asFetch = (fn: unknown) => fn as typeof fetch;
const limiter = () => createRateLimiter({ limit: 100, windowMs: 60_000 });

describe('acceptGeocode', () => {
  const hit = (over: Partial<{ lat: number; lon: number; confidence: number; layer: string }> = {}) => ({
    lat: 51,
    lon: 4,
    confidence: 0.8,
    layer: 'street',
    ...over,
  });

  it('maps layers to quality', () => {
    expect(acceptGeocode(hit({ layer: 'address' }), 'BE', index)).toEqual({ accepted: true, quality: 'address' });
    expect(acceptGeocode(hit({ layer: 'venue' }), 'BE', index)).toEqual({ accepted: true, quality: 'address' });
    expect(acceptGeocode(hit({ layer: 'street' }), 'BE', index)).toEqual({ accepted: true, quality: 'street' });
    for (const layer of ['postalcode', 'locality', 'localadmin']) {
      expect(acceptGeocode(hit({ layer }), 'BE', index)).toEqual({ accepted: true, quality: 'locality' });
    }
  });

  it('rejects coarse layers, weak confidence and a point in another country', () => {
    for (const layer of ['country', 'macroregion', 'region', 'county']) {
      expect(acceptGeocode(hit({ layer }), 'BE', index).accepted).toBe(false);
    }
    expect(acceptGeocode(hit({ confidence: 0.29 }), 'BE', index)).toMatchObject({
      accepted: false,
      reason: 'low_confidence',
    });
    expect(acceptGeocode(hit({ confidence: 0.3 }), 'BE', index).accepted).toBe(true);
    expect(acceptGeocode(hit({ lon: 9 }), 'BE', index)).toMatchObject({ accepted: false, reason: 'wrong_country' });
  });

  it('accepts a coastal point that lies in no polygon', () => {
    expect(acceptGeocode(hit({ lon: 0, lat: 51 }), 'BE', index).accepted).toBe(true);
  });
});

describe('geocodePlace', () => {
  const place = { address: 'Example Street 1', city: 'Antwerp', countryIso2: 'BE' };

  it('stores a found result and serves the second call from the cache', async () => {
    const store = memoryRouteStore();
    const stub = vi.fn(async () => json(sample('geocode-ok.json')));
    const ors = { apiKey: 'k', fetch: asFetch(stub), limiter: limiter() };
    const first = await geocodePlace(place, { store, index, ors });
    const second = await geocodePlace(place, { store, index, ors });
    expect(first).toEqual({ coord: { lat: 51.2194, lon: 4.4024 }, quality: 'street' });
    expect(second).toEqual(first);
    expect(stub).toHaveBeenCalledTimes(1);
  });

  it('caches a real not-found and returns null', async () => {
    const store = memoryRouteStore();
    const stub = vi.fn(async () => json(sample('geocode-empty.json')));
    const ors = { apiKey: 'k', fetch: asFetch(stub), limiter: limiter() };
    expect(await geocodePlace(place, { store, index, ors })).toBeNull();
    // A not-found is retried once through the free-text locality search (A1), then cached as a whole.
    expect(stub).toHaveBeenCalledTimes(2);
    expect(await geocodePlace(place, { store, index, ors })).toBeNull();
    expect(stub).toHaveBeenCalledTimes(2);
  });

  it('degrades a coarse layer to null', async () => {
    const ors = { apiKey: 'k', fetch: asFetch(async () => json(sample('geocode-coarse.json'))), limiter: limiter() };
    expect(await geocodePlace(place, { store: memoryRouteStore(), index, ors })).toBeNull();
  });

  it('degrades a result in another country to null', async () => {
    const ors = { apiKey: 'k', fetch: asFetch(async () => json(sample('geocode-ok.json'))), limiter: limiter() };
    expect(await geocodePlace({ ...place, countryIso2: 'DE' }, { store: memoryRouteStore(), index, ors })).toBeNull();
  });

  it('rethrows a provider error and never stores it (Pitfall 8)', async () => {
    const store = memoryRouteStore();
    const put = vi.spyOn(store, 'putGeo');
    const down = asFetch(async () => json({ error: 'x' }, 429));
    await expect(
      geocodePlace(place, { store, index, ors: { apiKey: 'k', fetch: down, limiter: limiter() } }),
    ).rejects.toMatchObject({ name: 'ProviderUnavailable' });
    expect(put).not.toHaveBeenCalled();
    // The next call retries instead of reading a poisoned "not found".
    const ok = asFetch(async () => json(sample('geocode-ok.json')));
    const res = await geocodePlace(place, { store, index, ors: { apiKey: 'k', fetch: ok, limiter: limiter() } });
    expect(res).not.toBeNull();
  });

  it('skips the call for a place without any address data', async () => {
    const stub = vi.fn();
    const res = await geocodePlace(
      { countryIso2: 'BE' },
      { store: memoryRouteStore(), index, ors: { apiKey: 'k', fetch: asFetch(stub), limiter: limiter() } },
    );
    expect(res).toBeNull();
    expect(stub).not.toHaveBeenCalled();
  });
});

describe('acceptGeocode on recorded live Pelias responses (A1)', () => {
  type Feature = { geometry: { coordinates: [number, number] }; properties: { layer: string; confidence: number } };
  const first = (name: string) => {
    const f = (sample(name) as { features: Feature[] }).features[0]!;
    return {
      lon: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
      layer: f.properties.layer,
      confidence: f.properties.confidence,
    };
  };

  it('rejects the live country-centroid fallback for an unknown Antwerp street', () => {
    expect(acceptGeocode(first('live-geocode-antwerp.json'), 'BE', index)).toEqual({
      accepted: false,
      reason: 'coarse_layer',
    });
  });

  it('accepts the live Poznan locality answer (confidence 0.6, layer locality)', () => {
    const poland = buildBorderIndex({
      type: 'FeatureCollection',
      features: [{ properties: { ISO_A2_EH: 'PL' }, geometry: { type: 'Polygon', coordinates: square(14, 24, 49, 55) } }],
    });
    expect(acceptGeocode(first('live-geocode-poznan.json'), 'PL', poland)).toEqual({
      accepted: true,
      quality: 'locality',
    });
  });
});
