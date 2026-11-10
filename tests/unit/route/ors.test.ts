import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRateLimiter } from '@/lib/api/rate-limit';
import { NoRoute, ProviderUnavailable, orsDirections, orsGeocode, type OrsDeps } from '@/lib/route/ors';
import { haversineKm } from '@/lib/route/sampler';

// Offline: fetch is always the injected stub (D-21).
const SECRET = 'test-secret-key-0123456789';

function sample(name: string): unknown {
  return JSON.parse(readFileSync(path.join(process.cwd(), 'tests/fixtures/ors', name), 'utf8'));
}

type WayBody = { features: { properties: { extras: { waycategory: { values: number[][] } } } }[] };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const asFetch = (fn: unknown) => fn as typeof fetch;

function deps(fetchImpl: typeof fetch, extra: Partial<OrsDeps> = {}): OrsDeps {
  return {
    apiKey: SECRET,
    fetch: fetchImpl,
    limiter: createRateLimiter({ limit: 100, windowMs: 60_000 }),
    ...extra,
  };
}

const A = { lat: 51.2, lon: 4.4 };
const B = { lat: 50.9, lon: 5.0 };

describe('orsDirections request', () => {
  it('posts the documented body with the key in the Authorization header only', async () => {
    const stub = vi.fn(async () => json(sample('directions-ok.json')));
    await orsDirections(A, B, deps(asFetch(stub)));
    const [url, init] = stub.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.openrouteservice.org/v2/directions/driving-hgv/geojson');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(SECRET);
    // Live finding (plan 02-10): the geojson endpoint rejects a plain application/json Accept with 406.
    expect(headers.Accept).toContain('application/geo+json');
    expect(url).not.toContain(SECRET);
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toEqual({
      coordinates: [
        [4.4, 51.2],
        [5.0, 50.9],
      ],
      extra_info: ['waycategory'],
      instructions: false,
      radiuses: [-1, -1],
    });
    expect(body).not.toHaveProperty('geometry_simplify');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('parses distance, duration and full geometry', async () => {
    const r = await orsDirections(A, B, deps(asFetch(async () => json(sample('directions-ok.json')))));
    expect(r.distanceKm).toBe(52);
    expect(r.durationH).toBe(0.8);
    expect(r.geometry).toHaveLength(4);
    expect(r.ferry).toBe(false);
    expect(r.ferryKm).toBe(0);
    expect(r.provider).toBe('ors');
  });
});

describe('ferry detection (waycategory bit 8)', () => {
  it('flags value 9 and measures exactly that index range of the full geometry', async () => {
    const r = await orsDirections(A, B, deps(asFetch(async () => json(sample('directions-ferry.json')))));
    expect(r.ferry).toBe(true);
    const expected = haversineKm([1.0, 51.0], [1.1, 51.0]) + haversineKm([1.1, 51.0], [1.2, 51.0]);
    expect(r.ferryKm).toBeCloseTo(expected, 0);
    expect(r.ferryKm).toBeLessThan(haversineKm([1.0, 51.0], [1.4, 51.0]));
  });

  it.each([8, 9, 12, 13, 24])('treats value %i as ferry', async (value) => {
    const body = sample('directions-ferry.json') as WayBody;
    body.features[0]!.properties.extras.waycategory.values = [[0, 4, value]];
    const r = await orsDirections(A, B, deps(asFetch(async () => json(body))));
    expect(r.ferry).toBe(true);
  });

  it.each([1, 2, 4, 5, 16])('does not treat value %i as ferry', async (value) => {
    const body = sample('directions-ferry.json') as WayBody;
    body.features[0]!.properties.extras.waycategory.values = [[0, 4, value]];
    const r = await orsDirections(A, B, deps(asFetch(async () => json(body))));
    expect(r.ferry).toBe(false);
    expect(r.ferryKm).toBe(0);
  });
});

describe('failure modes', () => {
  it.each([401, 403, 429, 500, 502, 503])('HTTP %i is ProviderUnavailable', async (status) => {
    const stub = asFetch(async () => json({ error: 'nope' }, status));
    await expect(orsDirections(A, B, deps(stub))).rejects.toBeInstanceOf(ProviderUnavailable);
    await expect(orsGeocode({ countryIso2: 'BE', city: 'Antwerp' }, deps(stub))).rejects.toBeInstanceOf(
      ProviderUnavailable,
    );
  });

  it('a timeout and a network error are ProviderUnavailable', async () => {
    const timeout = asFetch(async () => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    const network = asFetch(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(orsDirections(A, B, deps(timeout))).rejects.toMatchObject({ reason: 'timeout' });
    await expect(orsDirections(A, B, deps(network))).rejects.toMatchObject({ reason: 'network' });
  });

  it('ORS error codes 2009 and 2010 are NoRoute, other 400s are unavailable', async () => {
    for (const code of [2009, 2010]) {
      const stub = asFetch(async () => json({ error: { code, message: 'x' } }, 404));
      await expect(orsDirections(A, B, deps(stub))).rejects.toBeInstanceOf(NoRoute);
    }
    const other = asFetch(async () => json({ error: { code: 2004, message: 'x' } }, 400));
    await expect(orsDirections(A, B, deps(other))).rejects.toBeInstanceOf(ProviderUnavailable);
  });

  it('an invalid body is ProviderUnavailable', async () => {
    const stub = asFetch(async () => json({ features: [{ nope: true }] }));
    await expect(orsDirections(A, B, deps(stub))).rejects.toMatchObject({ reason: 'invalid_response' });
  });

  it('the key never appears in an error message', async () => {
    for (const status of [401, 429, 500]) {
      const stub = asFetch(async () => json({ error: 'x' }, status));
      let caught: unknown;
      try {
        await orsDirections(A, B, deps(stub));
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ProviderUnavailable);
      expect((caught as Error).message).not.toContain(SECRET);
      expect(JSON.stringify(caught)).not.toContain(SECRET);
    }
  });

  it('a denied limiter hit throws without calling fetch', async () => {
    const stub = vi.fn();
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    limiter.hit('directions');
    await expect(orsDirections(A, B, { apiKey: SECRET, fetch: asFetch(stub), limiter })).rejects.toMatchObject({
      reason: 'rate_limited_locally',
    });
    expect(stub).not.toHaveBeenCalled();
  });
});

describe('orsGeocode', () => {
  it('builds the structured query and returns the first feature', async () => {
    const stub = vi.fn(async () => json(sample('geocode-ok.json')));
    const hit = await orsGeocode(
      { address: 'Example Street 1', postcode: '2000', city: 'Antwerp', countryIso2: 'BE' },
      deps(asFetch(stub)),
    );
    const [url, init] = stub.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.pathname).toBe('/geocode/search/structured');
    expect(url.searchParams.get('address')).toBe('Example Street 1');
    expect(url.searchParams.get('postalcode')).toBe('2000');
    expect(url.searchParams.get('locality')).toBe('Antwerp');
    expect(url.searchParams.get('country')).toBe('BE');
    expect(url.searchParams.get('size')).toBe('1');
    expect(url.searchParams.has('api_key')).toBe(false);
    expect((init.headers as Record<string, string>).Authorization).toBe(SECRET);
    expect(hit).toMatchObject({ lat: 51.2194, lon: 4.4024, confidence: 0.8, layer: 'street' });
  });

  it('query mode puts the key into the URL object only', async () => {
    const stub = vi.fn(async () => json(sample('geocode-ok.json')));
    await orsGeocode({ city: 'Antwerp', countryIso2: 'BE' }, deps(asFetch(stub), { geocodeAuth: 'query' }));
    const [url, init] = stub.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.searchParams.get('api_key')).toBe(SECRET);
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('retries a coarse country-centroid answer through the free-text locality search (live finding, A1)', async () => {
    const stub = vi
      .fn()
      .mockResolvedValueOnce(json(sample('live-geocode-antwerp.json')))
      .mockResolvedValueOnce(json(sample('live-geocode-poznan.json')));
    const hit = await orsGeocode(
      { address: 'Havenlaan 21', postcode: '2030', city: 'Antwerp', countryIso2: 'BE' },
      deps(asFetch(stub)),
    );
    expect(stub).toHaveBeenCalledTimes(2);
    const [retryUrl, retryInit] = stub.mock.calls[1] as unknown as [URL, RequestInit];
    expect(retryUrl.pathname).toBe('/geocode/search');
    expect(retryUrl.searchParams.get('text')).toBe('Antwerp');
    expect(retryUrl.searchParams.get('boundary.country')).toBe('BE');
    expect(retryUrl.searchParams.get('layers')).toBe('locality');
    expect(retryUrl.searchParams.has('api_key')).toBe(false);
    expect((retryInit.headers as Record<string, string>).Authorization).toBe(SECRET);
    expect(hit?.layer).toBe('locality');
  });

  it('keeps the coarse answer when the retry is no better', async () => {
    const coarse = vi.fn(async () => json(sample('live-geocode-antwerp.json')));
    const hit = await orsGeocode(
      { address: 'Havenlaan 21', postcode: '2030', city: 'Antwerp', countryIso2: 'BE' },
      deps(asFetch(coarse)),
    );
    expect(coarse).toHaveBeenCalledTimes(2);
    expect(hit?.layer).toBe('country');
  });

  it('does not retry a usable answer or a place without a city', async () => {
    const stub = vi.fn(async () => json(sample('live-geocode-poznan.json')));
    await orsGeocode(
      { address: 'ulica Magazynowa 4', postcode: '61-001', city: 'Poznań', countryIso2: 'PL' },
      deps(asFetch(stub)),
    );
    expect(stub).toHaveBeenCalledTimes(1);
    const noCity = vi.fn(async () => json(sample('live-geocode-antwerp.json')));
    await orsGeocode({ postcode: '2030', countryIso2: 'BE' }, deps(asFetch(noCity)));
    expect(noCity).toHaveBeenCalledTimes(1);
  });

  it('an empty feature list is a real not-found (null)', async () => {
    const hit = await orsGeocode(
      { city: 'Nowhere', countryIso2: 'BE' },
      deps(asFetch(async () => json(sample('geocode-empty.json')))),
    );
    expect(hit).toBeNull();
  });
});
