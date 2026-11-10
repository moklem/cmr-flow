import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { normalize } from '@/lib/validation/match';
import type { PlaceRef, ProviderRoute, RouteProvider } from './provider-types';

// Recorded routes (D-04): committed JSON under fixtures/routes/*.json, keyed by the normalised
// place pair so they also serve the stateless API. They carry from/to coordinates (no geocoding
// needed) and the ferry flag computed from the full ORS response (Pitfall 10).

const coord = z.object({ lat: z.number(), lon: z.number(), label: z.string() });

export const routeFixtureSchema = z.object({
  schema: z.literal(1),
  key: z.string().min(1),
  orderIds: z.array(z.string()),
  provider: z.string(),
  profile: z.literal('driving-hgv'),
  recordedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  from: coord,
  to: coord,
  distanceKm: z.number(),
  durationH: z.number(),
  ferry: z.boolean(),
  ferryKm: z.number(),
  geometry: z.object({
    type: z.literal('LineString'),
    coordinates: z.array(z.tuple([z.number(), z.number()])).min(2),
  }),
});

export type RouteFixture = z.infer<typeof routeFixtureSchema>;

const side = (p: PlaceRef) => `${normalize(p.city)}|${p.countryIso2.trim().toLowerCase()}`;

/** `<city>|<iso2>><city>|<iso2>`, lower case, accents removed. */
export function fixtureKey(from: PlaceRef, to: PlaceRef): string {
  return `${side(from)}>${side(to)}`;
}

const cache = new Map<string, Map<string, RouteFixture>>();

/** Read every `*.json` in the folder. A missing or empty folder is an empty map; an invalid file throws with its name. */
export function loadFixtures(dir: string = path.join(process.cwd(), 'fixtures', 'routes')): Map<string, RouteFixture> {
  const hit = cache.get(dir);
  if (hit) return hit;
  const out = new Map<string, RouteFixture>();
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  for (const file of files.sort()) {
    let parsed: RouteFixture;
    try {
      parsed = routeFixtureSchema.parse(JSON.parse(readFileSync(path.join(dir, file), 'utf8')));
    } catch (err) {
      throw new Error(`invalid route fixture ${file}: ${err instanceof Error ? err.message.slice(0, 200) : 'unreadable'}`);
    }
    out.set(parsed.key.toLowerCase(), parsed);
  }
  cache.set(dir, out);
  return out;
}

export function fixtureProvider(fixtures: Map<string, RouteFixture>): RouteProvider {
  return {
    name: 'fixture',
    async route(req) {
      const fx = fixtures.get(fixtureKey(req.from, req.to));
      if (!fx) return null;
      const route: ProviderRoute = {
        distanceKm: fx.distanceKm,
        durationH: fx.durationH,
        ferry: fx.ferry,
        ferryKm: fx.ferryKm,
        geometry: fx.geometry.coordinates,
        from: { lat: fx.from.lat, lon: fx.from.lon },
        to: { lat: fx.to.lat, lon: fx.to.lon },
        provider: 'fixture',
        geocodeQuality: null,
      };
      return route;
    },
  };
}
