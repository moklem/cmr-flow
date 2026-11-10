import { log, summarizeError } from '@/lib/log';
import type { BorderIndex } from './borders';
import { routeKey, type RouteStore } from './cache';
import { fixtureProvider, type RouteFixture } from './fixtures';
import { geocodePlace } from './geocode';
import { NoRoute, ProviderUnavailable, orsDirections, type OrsDeps } from './ors';
import type { GeocodeQuality, PlaceRef, ProviderRoute, RouteProvider } from './provider-types';
import { simplifyGeometry } from './simplify';

// Provider chain (D-03, D-04). Providers are injected, so tests never touch the network.

export type { RouteProvider };

export type OrsProviderDeps = OrsDeps & { store: RouteStore; index: BorderIndex };

const QUALITY_RANK: Record<GeocodeQuality, number> = { address: 0, street: 1, locality: 2 };
const worse = (a: GeocodeQuality, b: GeocodeQuality): GeocodeQuality => (QUALITY_RANK[a] >= QUALITY_RANK[b] ? a : b);

/**
 * Live ORS: geocode both places through the cache (a rejected geocode means no route from this
 * provider), read the route cache, otherwise ask ORS and store the SIMPLIFIED geometry together
 * with the ferry data computed from the full response. Provider errors propagate (never cached).
 */
export function orsProvider(deps: OrsProviderDeps): RouteProvider {
  const { store, index, ...ors } = deps;
  return {
    name: 'ors',
    async route({ from, to }) {
      const geo = { store, index, ors };
      const a = await geocodePlace(from, geo);
      if (!a) return null;
      const b = await geocodePlace(to, geo);
      if (!b) return null;
      const quality = worse(a.quality, b.quality);

      const key = routeKey(a.coord, b.coord);
      const cached = await store.getRoute(key);
      if (cached) {
        return {
          distanceKm: cached.distanceKm,
          durationH: cached.durationH,
          ferry: cached.ferry,
          ferryKm: cached.ferryKm,
          geometry: cached.geometry,
          from: a.coord,
          to: b.coord,
          provider: 'ors',
          geocodeQuality: quality,
        };
      }

      const fresh = await orsDirections(a.coord, b.coord, ors);
      await store.putRoute(key, {
        distanceKm: fresh.distanceKm,
        durationH: fresh.durationH,
        ferry: fresh.ferry ?? false,
        ferryKm: fresh.ferryKm,
        geometry: simplifyGeometry(fresh.geometry),
        provider: 'ors',
      });
      return { ...fresh, geocodeQuality: quality };
    },
  };
}

/** First provider with a route wins. Unavailable providers, no-route answers and nulls move on; nothing throws. */
export async function runChain(
  providers: RouteProvider[],
  req: { from: PlaceRef; to: PlaceRef },
): Promise<{ route: ProviderRoute; provider: 'ors' | 'fixture' } | null> {
  for (const p of providers) {
    try {
      const route = await p.route(req);
      if (route) return { route, provider: p.name };
    } catch (err) {
      if (err instanceof ProviderUnavailable) log.warn({ provider: p.name, reason: err.reason }, 'route provider unavailable');
      else if (err instanceof NoRoute) log.warn({ provider: p.name }, 'route provider found no route');
      else log.error({ provider: p.name, err: summarizeError(err) }, 'route provider failed');
    }
  }
  return null;
}

/** The documented default chain: live ORS (only with a key) first, recorded fixtures second. */
export function defaultChain(opts: {
  apiKey?: string | undefined;
  store: RouteStore;
  index: BorderIndex;
  fixtures: Map<string, RouteFixture>;
}): RouteProvider[] {
  const chain: RouteProvider[] = [];
  if (opts.apiKey) chain.push(orsProvider({ apiKey: opts.apiKey, store: opts.store, index: opts.index }));
  chain.push(fixtureProvider(opts.fixtures));
  return chain;
}
