import { geoKey, type RouteStore } from './cache';
import { countryAt, type BorderIndex } from './borders';
import { orsGeocode, type GeocodeHit, type OrsDeps } from './ors';
import type { Coord, GeocodeQuality, PlaceRef } from './provider-types';

// Geocode acceptance rule (RESEARCH Pattern 3, Pitfall 7). The seed orders use real cities with
// invented streets, so a fallback to a locality is fine; only a wrong country, a coarse layer or a
// very weak match degrades the check to countries_only.

export const ACCEPT_LAYERS = new Set(['address', 'street', 'postalcode', 'locality', 'localadmin', 'venue']);
export const COARSE_LAYERS = new Set(['country', 'macroregion', 'region', 'county']);
/** Assumption A1: tuned on the first live responses (plan 10). */
export const MIN_CONFIDENCE = 0.3;

export type GeocodeVerdict =
  | { accepted: true; quality: GeocodeQuality }
  | { accepted: false; reason: 'coarse_layer' | 'unknown_layer' | 'low_confidence' | 'wrong_country' };

const QUALITY_BY_LAYER: Record<string, GeocodeQuality> = {
  address: 'address',
  venue: 'address',
  street: 'street',
};

export function acceptGeocode(
  hit: Pick<GeocodeHit, 'lat' | 'lon' | 'confidence' | 'layer'>,
  declaredIso2: string,
  index: BorderIndex,
): GeocodeVerdict {
  if (COARSE_LAYERS.has(hit.layer)) return { accepted: false, reason: 'coarse_layer' };
  if (!ACCEPT_LAYERS.has(hit.layer)) return { accepted: false, reason: 'unknown_layer' };
  if (hit.confidence < MIN_CONFIDENCE) return { accepted: false, reason: 'low_confidence' };
  // A coastal point can fall outside its 50m polygon (null): that is not a country mismatch.
  const country = countryAt(index, hit.lon, hit.lat, declaredIso2);
  if (country !== null && country !== declaredIso2) return { accepted: false, reason: 'wrong_country' };
  return { accepted: true, quality: QUALITY_BY_LAYER[hit.layer] ?? 'locality' };
}

export type GeocodeDeps = { store: RouteStore; index: BorderIndex; ors: OrsDeps };

export type GeocodeResult = { coord: Coord; quality: GeocodeQuality };

/**
 * Cache first, then ORS. Stores real answers (30 days) and real empty answers (1 day). A
 * ProviderUnavailable propagates and is never stored. Returns null when nothing usable was found.
 */
export async function geocodePlace(place: PlaceRef, deps: GeocodeDeps): Promise<GeocodeResult | null> {
  if (!place.address && !place.postcode && !place.city) return null;
  const key = geoKey(place);
  const cached = await deps.store.getGeo(key);
  let hit: Pick<GeocodeHit, 'lat' | 'lon' | 'confidence' | 'layer'> | null;
  if (cached) {
    hit =
      cached.found && cached.lat !== null && cached.lon !== null
        ? { lat: cached.lat, lon: cached.lon, confidence: cached.confidence ?? 0, layer: cached.layer ?? '' }
        : null;
  } else {
    const fresh = await orsGeocode(place, deps.ors);
    const verdict = fresh ? acceptGeocode(fresh, place.countryIso2, deps.index) : null;
    await deps.store.putGeo(
      key,
      fresh
        ? {
            found: true,
            lat: fresh.lat,
            lon: fresh.lon,
            confidence: fresh.confidence,
            layer: fresh.layer,
            quality: verdict?.accepted ? verdict.quality : null,
            label: fresh.label,
          }
        : { found: false, lat: null, lon: null, confidence: null, layer: null, quality: null, label: null },
    );
    hit = fresh;
  }
  if (!hit) return null;
  const verdict = acceptGeocode(hit, place.countryIso2, deps.index);
  if (!verdict.accepted) return null;
  return { coord: { lat: hit.lat, lon: hit.lon }, quality: verdict.quality };
}
