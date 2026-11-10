// Types shared by the route pipeline modules (ors, cache, providers, check, fixtures). Types only.

export type Coord = { lat: number; lon: number };

/** A place as it appears on an order or CMR. Only the declared country is mandatory. */
export type PlaceRef = {
  address?: string | null;
  postcode?: string | null;
  city?: string | null;
  countryIso2: string;
};

export type GeocodeQuality = 'address' | 'street' | 'locality';

/** A route as delivered by a provider. `ferry` is optional: a provider without that information leaves it out. */
export type ProviderRoute = {
  distanceKm: number;
  durationH: number;
  ferry?: boolean;
  ferryKm: number;
  /** [lon, lat] pairs. Used for segmenting and cache storage only, never returned to callers. */
  geometry: [number, number][];
  from: Coord;
  to: Coord;
  provider: 'ors' | 'fixture';
  geocodeQuality?: GeocodeQuality | null;
};

export interface RouteProvider {
  name: 'ors' | 'fixture';
  route(req: { from: PlaceRef; to: PlaceRef }): Promise<ProviderRoute | null>;
}
