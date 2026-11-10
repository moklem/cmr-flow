import { describe, expect, it } from 'vitest';
import {
  GEO_EMPTY_TTL_MS,
  GEO_FOUND_TTL_MS,
  ROUTE_TTL_MS,
  geoKey,
  memoryRouteStore,
  routeKey,
  type GeoEntry,
  type RouteEntry,
} from '@/lib/route/cache';

const found: GeoEntry = { found: true, lat: 51, lon: 4, confidence: 0.8, layer: 'street', quality: 'street', label: 'x' };
const empty: GeoEntry = { found: false, lat: null, lon: null, confidence: null, layer: null, quality: null, label: null };
const route: RouteEntry = {
  distanceKm: 10,
  durationH: 0.2,
  ferry: false,
  ferryKm: 0,
  geometry: [
    [4, 51],
    [5, 51],
  ],
  provider: 'ors',
};

describe('keys', () => {
  it('geoKey normalises case, accents and spacing', () => {
    const a = geoKey({ address: 'Rue de l’Église  12', postcode: '1000', city: 'Brussels', countryIso2: 'BE' });
    const b = geoKey({ address: 'rue de l eglise 12', postcode: '1000', city: 'BRUSSELS', countryIso2: 'be' });
    expect(a).toBe(b);
    expect(a).toContain('|');
  });

  it('routeKey rounds coordinates to 4 decimals', () => {
    expect(routeKey({ lat: 51.200004, lon: 4.4 }, { lat: 50.9, lon: 5.00004 })).toBe(
      routeKey({ lat: 51.2, lon: 4.4 }, { lat: 50.9, lon: 5.0 }),
    );
    expect(routeKey({ lat: 51.2001, lon: 4.4 }, { lat: 50.9, lon: 5 })).not.toBe(
      routeKey({ lat: 51.2, lon: 4.4 }, { lat: 50.9, lon: 5 }),
    );
  });
});

describe('memoryRouteStore TTLs', () => {
  it('keeps a found geocode for 30 days, a not-found for 1 day, a route for 7 days', async () => {
    let t = 1_000_000;
    const store = memoryRouteStore(() => t);
    await store.putGeo('f', found);
    await store.putGeo('e', empty);
    await store.putRoute('r', route);

    t += GEO_EMPTY_TTL_MS - 1;
    expect(await store.getGeo('e')).toEqual(empty);
    t += 2;
    expect(await store.getGeo('e')).toBeNull();
    expect(await store.getGeo('f')).toEqual(found);

    t = 1_000_000 + ROUTE_TTL_MS - 1;
    expect(await store.getRoute('r')).toEqual(route);
    t += 2;
    expect(await store.getRoute('r')).toBeNull();

    t = 1_000_000 + GEO_FOUND_TTL_MS + 1;
    expect(await store.getGeo('f')).toBeNull();
  });

  it('constants are the documented durations', () => {
    expect(GEO_FOUND_TTL_MS).toBe(30 * 86_400_000);
    expect(GEO_EMPTY_TTL_MS).toBe(86_400_000);
    expect(ROUTE_TTL_MS).toBe(7 * 86_400_000);
  });
});
