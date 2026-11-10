import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import { loadBorderIndex, segmentRoute, type BorderIndex } from './borders';
import { prismaRouteStore, type RouteStore } from './cache';
import { loadFixtures } from './fixtures';
import type { PlaceRef } from './provider-types';
import { defaultChain, runChain, type RouteProvider } from './providers';
import { evaluateRoute } from './rules';
import { loadRulesData } from './rules-data';
import { iso2Schema } from './schema';
import type { RouteCheckResult, RouteInfo, RulesData } from './types';

// checkRoute turns two places and a transport date into a RouteCheckResult (FR-R-01..03, D-04).
// All network work happens here, never inside a database transaction. Geometry is used only to
// segment countries; the provider simplifies it (see simplify.ts) before it goes into the route
// cache, and the returned result never carries geometry.

export type CheckRouteInput = {
  takingOver: PlaceRef;
  delivery: PlaceRef;
  transportDate: string;
  dangerousGoods: boolean;
  consigneeAcceptsDigital: boolean;
  transitOverride?: string[] | null;
  source: 'order' | 'cmr';
};

export type CheckDeps = {
  providers: RouteProvider[];
  store: RouteStore;
  borders: BorderIndex;
  rules: RulesData;
};

/** Upper-case, trim, de-duplicate and validate the two-letter codes. Known-country checks belong to the callers. */
function normaliseOverride(codes: string[]): string[] {
  return [...new Set(codes.map((c) => iso2Schema.parse(c.trim().toUpperCase())))];
}

export async function checkRoute(input: CheckRouteInput, deps: CheckDeps): Promise<RouteCheckResult> {
  const start = input.takingOver.countryIso2.trim().toUpperCase();
  const end = input.delivery.countryIso2.trim().toUpperCase();

  const found = await runChain(deps.providers, { from: input.takingOver, to: input.delivery });

  let transit: { iso2: string; km: number | null }[] = [];
  let ferry = false;
  let route: RouteInfo;
  if (found) {
    const seg = segmentRoute(found.route.geometry, deps.borders, { startIso2: start, endIso2: end });
    transit = seg.transit;
    const providerFerry = found.route.ferry;
    ferry = typeof providerFerry === 'boolean' ? providerFerry : seg.ferryInferred;
    route = {
      distanceKm: found.route.distanceKm,
      durationH: found.route.durationH,
      quality: 'routed',
      overridden: false,
      provider: found.provider,
      geocodeQuality: found.route.geocodeQuality ?? null,
      ...(typeof providerFerry === 'boolean' ? {} : { ferryInferred: true }),
    };
  } else {
    route = { distanceKm: null, durationH: null, quality: 'countries_only', overridden: false, provider: 'none' };
  }

  if (input.transitOverride) {
    const computedKm = new Map(transit.map((t) => [t.iso2, t.km]));
    transit = normaliseOverride(input.transitOverride)
      .filter((c) => c !== start && c !== end)
      .map((iso2) => ({ iso2, km: computedKm.get(iso2) ?? null }));
    route = { ...route, overridden: true };
  }

  const result = evaluateRoute(
    {
      start,
      end,
      transit,
      ferry,
      transportDate: input.transportDate,
      dangerousGoods: input.dangerousGoods,
      consigneeAcceptsDigital: input.consigneeAcceptsDigital,
      route,
    },
    deps.rules,
  );
  return { ...result, input: { source: input.source } };
}

/** The real dependencies. ORS is only part of the chain when ORS_API_KEY is set. */
export function defaultCheckDeps(): CheckDeps {
  const store = prismaRouteStore(prisma);
  const borders = loadBorderIndex();
  const providers = defaultChain({
    apiKey: env.ORS_API_KEY,
    store,
    index: borders,
    fixtures: loadFixtures(),
  });
  return { providers, store, borders, rules: loadRulesData() };
}
