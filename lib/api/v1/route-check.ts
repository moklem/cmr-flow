import { ApiError } from '@/lib/api/errors';
import type { RouteCheckApiResult, RouteCheckRequest } from '@/lib/api/v1/spec/route-check';
import { loadIsoCountries } from '@/lib/data/loaders';
import { ROUTE_ADVISORY_EN } from '@/lib/legal/labels';
import { checkRoute, type CheckDeps } from '@/lib/route/check';
import { flagMessageEn, reasonMessageEn } from '@/lib/route/reason-text';

/**
 * Stateless route check for POST /api/v1/route-check (FR-R-07). Validates the country codes
 * against the known list (422 UNKNOWN_COUNTRY), runs the engine and maps the result to the API
 * shape: no `input` and no `override` (so no override author or free text can leave), an English
 * `message` on every reason and flag, and the advisory line. Nothing is stored here; only the
 * geocode and route caches that the providers own may be written.
 */
export async function handleRouteCheck(
  body: RouteCheckRequest,
  deps: CheckDeps,
): Promise<RouteCheckApiResult> {
  const known = loadIsoCountries();
  const codes = [
    body.takingOver.countryIso2,
    body.delivery.countryIso2,
    ...(body.transitOverride ?? []).map((c) => c.trim().toUpperCase()),
  ];
  const unknown = [...new Set(codes.filter((c) => !known.has(c)))];
  if (unknown.length > 0) {
    throw new ApiError(422, 'UNKNOWN_COUNTRY', 'Unknown country code', { codes: unknown });
  }

  const r = await checkRoute(
    {
      takingOver: body.takingOver,
      delivery: body.delivery,
      transportDate: body.transportDate,
      dangerousGoods: body.dangerousGoods,
      consigneeAcceptsDigital: body.consigneeAcceptsDigital,
      transitOverride: body.transitOverride ?? null,
      source: 'order',
    },
    deps,
  );

  return {
    verdict: r.verdict,
    reasons: r.reasons.map((x) => ({ ...x, message: reasonMessageEn(x) })),
    flags: r.flags.map((x) => ({ ...x, message: flagMessageEn(x) })),
    countries: r.countries,
    route: r.route,
    dataVersion: r.dataVersion,
    evaluatedAt: r.evaluatedAt,
    transportDate: r.transportDate,
    advisory: ROUTE_ADVISORY_EN,
  };
}
