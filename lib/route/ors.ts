import { z } from 'zod';
import { createRateLimiter, type RateLimiter } from '@/lib/api/rate-limit';
import type { Coord, PlaceRef, ProviderRoute } from './provider-types';
import { haversineKm } from './sampler';

// OpenRouteService client (FR-R-01, FR-R-02). Plain fetch, injected for tests.
// T-02-17: the API key only goes into the Authorization header (or, in query mode for geocoding,
// into a URL object that is never logged). It is never part of an Error message.

export const ORS_BASE_URL = 'https://api.openrouteservice.org';

/** The ORS Standard plan allows 40 directions per minute; stay below it (D-04). */
export const orsLimiter: RateLimiter = createRateLimiter({ limit: 30, windowMs: 60_000 });

/**
 * Assumption A3: the geocode endpoint accepts the key in the Authorization header. Plan 10 flips
 * this to 'query' if the live check says otherwise. The cast keeps TypeScript from narrowing it.
 */
export const DEFAULT_GEOCODE_AUTH = 'header' as 'header' | 'query';

export class ProviderUnavailable extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`route provider unavailable: ${reason}`);
    this.name = 'ProviderUnavailable';
    this.reason = reason;
  }
}

/** ORS answered but has no route (error codes 2009 and 2010). Not a failure of the key, never cached. */
export class NoRoute extends Error {
  constructor(message = 'no route found') {
    super(message);
    this.name = 'NoRoute';
  }
}

export type OrsDeps = {
  apiKey: string;
  fetch?: typeof fetch;
  limiter?: RateLimiter;
  baseUrl?: string;
  timeoutMs?: number;
  geocodeAuth?: 'header' | 'query';
};

export type GeocodeHit = { lat: number; lon: number; confidence: number; layer: string; label: string | null };

const geocodeResponseSchema = z.object({
  features: z.array(
    z.object({
      geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]).rest(z.number()) }),
      properties: z
        .object({
          confidence: z.number().optional(),
          layer: z.string().optional(),
          label: z.string().optional(),
        })
        .passthrough(),
    }),
  ),
});

const directionsResponseSchema = z.object({
  features: z
    .array(
      z.object({
        geometry: z.object({
          coordinates: z.array(z.tuple([z.number(), z.number()]).rest(z.number())).min(2),
        }),
        properties: z.object({
          summary: z.object({ distance: z.number(), duration: z.number() }),
          extras: z
            .object({
              waycategory: z
                .object({ values: z.array(z.tuple([z.number(), z.number(), z.number()])) })
                .optional(),
            })
            .optional(),
        }),
      }),
    )
    .min(1),
});

const NO_ROUTE_CODES = new Set([2009, 2010]);

async function send(
  deps: OrsDeps,
  limiterKey: string,
  url: URL | string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const limiter = deps.limiter ?? orsLimiter;
  if (!limiter.hit(limiterKey).allowed) throw new ProviderUnavailable('rate_limited_locally');
  const doFetch = deps.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, { ...init, signal: AbortSignal.timeout(deps.timeoutMs ?? timeoutMs) });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    throw new ProviderUnavailable(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network');
  }
  return res;
}

function checkStatus(res: Response): void {
  if (res.status === 401 || res.status === 403) throw new ProviderUnavailable(`auth_${res.status}`);
  if (res.status === 429) throw new ProviderUnavailable('rate_limited');
  if (res.status >= 500) throw new ProviderUnavailable(`server_${res.status}`);
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new ProviderUnavailable('invalid_response');
  }
}

/** Layers that only describe a country or a large region. Never accepted as a place (see geocode.ts). */
export const COARSE_LAYERS = new Set(['country', 'macroregion', 'region', 'county']);

async function geocodeRequest(url: URL, deps: OrsDeps): Promise<GeocodeHit | null> {
  const auth = deps.geocodeAuth ?? DEFAULT_GEOCODE_AUTH;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (auth === 'header') headers.Authorization = deps.apiKey;
  else url.searchParams.set('api_key', deps.apiKey);

  const res = await send(deps, 'geocode', url, { method: 'GET', headers }, 8000);
  checkStatus(res);
  if (!res.ok) throw new ProviderUnavailable(`http_${res.status}`);
  const parsed = geocodeResponseSchema.safeParse(await readJson(res));
  if (!parsed.success) throw new ProviderUnavailable('invalid_response');
  const f = parsed.data.features[0];
  if (!f) return null;
  const [lon, lat] = f.geometry.coordinates;
  return {
    lat,
    lon,
    confidence: f.properties.confidence ?? 0,
    layer: f.properties.layer ?? '',
    label: f.properties.label ?? null,
  };
}

function structuredUrl(place: PlaceRef, deps: OrsDeps): URL {
  const url = new URL(`${deps.baseUrl ?? ORS_BASE_URL}/geocode/search/structured`);
  if (place.address) url.searchParams.set('address', place.address);
  if (place.postcode) url.searchParams.set('postalcode', place.postcode);
  if (place.city) url.searchParams.set('locality', place.city);
  url.searchParams.set('country', place.countryIso2);
  url.searchParams.set('size', '1');
  return url;
}

/** Free-text city lookup restricted to the declared country and to the locality layer. */
function localityUrl(city: string, countryIso2: string, deps: OrsDeps): URL {
  const url = new URL(`${deps.baseUrl ?? ORS_BASE_URL}/geocode/search`);
  url.searchParams.set('text', city);
  url.searchParams.set('boundary.country', countryIso2);
  url.searchParams.set('layers', 'locality');
  url.searchParams.set('size', '1');
  return url;
}

/**
 * Structured geocode (Pelias). Returns the first feature or null for a real empty answer.
 * Live findings (plan 02-10, assumption A1): (1) a street address Pelias does not know (the seed
 * orders use real cities with invented streets) comes back as the country centroid with confidence
 * 0.1 instead of falling back to the city; (2) the structured endpoint only knows local city names
 * ("Antwerpen", "Koeln" work, "Antwerp", "Cologne", "Nuremberg" do not). So an empty or coarse
 * answer is retried once through the free-text search limited to the declared country and the
 * locality layer, which does resolve the English names; a usable retry replaces the first answer.
 */
export async function orsGeocode(place: PlaceRef, deps: OrsDeps): Promise<GeocodeHit | null> {
  const first = await geocodeRequest(structuredUrl(place, deps), deps);
  const weak = first === null || COARSE_LAYERS.has(first.layer);
  if (weak && place.city) {
    const retry = await geocodeRequest(localityUrl(place.city, place.countryIso2, deps), deps);
    if (retry && !COARSE_LAYERS.has(retry.layer)) return retry;
  }
  return first;
}

/**
 * Length of the coordinate index ranges whose waycategory has bit 8 (ferry and shuttle train).
 * Assumption A9: the ranges index the geometry coordinate array. Must run on the FULL geometry.
 */
export function ferryLengthKm(coords: [number, number][], values: [number, number, number][]): number {
  let km = 0;
  for (const [from, to, value] of values) {
    if ((value & 8) === 0) continue;
    const a = Math.max(0, from);
    const b = Math.min(coords.length - 1, to);
    for (let i = a; i < b; i++) km += haversineKm(coords[i]!, coords[i + 1]!);
  }
  return Math.round(km * 10) / 10;
}

/** HGV route between two points. Ferry data comes from the full response, before any simplification. */
export async function orsDirections(from: Coord, to: Coord, deps: OrsDeps): Promise<ProviderRoute> {
  const body = {
    coordinates: [
      [from.lon, from.lat],
      [to.lon, to.lat],
    ],
    extra_info: ['waycategory'],
    instructions: false,
    radiuses: [-1, -1],
  };
  const res = await send(
    deps,
    'directions',
    `${deps.baseUrl ?? ORS_BASE_URL}/v2/directions/driving-hgv/geojson`,
    {
      method: 'POST',
      headers: {
        Authorization: deps.apiKey,
        'Content-Type': 'application/json',
        // The geojson endpoint answers 406 to a plain application/json Accept (found live in plan 02-10).
        Accept: 'application/geo+json, application/json',
      },
      body: JSON.stringify(body),
    },
    15000,
  );
  checkStatus(res);
  if (res.status === 404 || res.status === 400) {
    let code: number | undefined;
    try {
      const err = (await res.json()) as { error?: { code?: number } | string };
      if (typeof err.error === 'object' && err.error) code = err.error.code;
    } catch {
      // unreadable body: fall through to the generic failure
    }
    if (code !== undefined && NO_ROUTE_CODES.has(code)) throw new NoRoute(`ors error ${code}`);
    throw new ProviderUnavailable(`bad_request_${res.status}`);
  }
  if (!res.ok) throw new ProviderUnavailable(`http_${res.status}`);
  const parsed = directionsResponseSchema.safeParse(await readJson(res));
  if (!parsed.success) throw new ProviderUnavailable('invalid_response');

  const feature = parsed.data.features[0]!;
  const geometry = feature.geometry.coordinates.map((c) => [c[0], c[1]] as [number, number]);
  const values = feature.properties.extras?.waycategory?.values ?? [];
  const ferry = values.some(([, , v]) => (v & 8) !== 0);
  return {
    distanceKm: Math.round((feature.properties.summary.distance / 1000) * 10) / 10,
    durationH: Math.round((feature.properties.summary.duration / 3600) * 100) / 100,
    ferry,
    ferryKm: ferry ? ferryLengthKm(geometry, values) : 0,
    geometry,
    from,
    to,
    provider: 'ors',
  };
}
