---
phase: 02-office-completeness-route-checker-and-external-api
plan: 05
subsystem: route
tags: [route-checker, openrouteservice, geocode, cache, provider-chain]
requires:
  - phase: 02-01
    provides: GeoCache and RouteCache models, ORS_API_KEY env setting
  - phase: 02-02
    provides: evaluateRoute, segmentRoute, border index, sampler
provides:
  - checkRoute orchestrator and defaultCheckDeps
  - ORS geocode and HGV directions wrappers with limiter and typed errors
  - geocode acceptance rule, RouteStore (memory and Prisma)
  - fixture provider (fixtures/routes/*.json loader) and provider chain
affects: [02-09, 02-10, 02-11, 02-15]
tech-stack:
  added: []
  patterns: ["all I/O injected (fetch, store, borders, rules, providers) so unit tests stay offline", "provider errors fall through the chain and are never cached"]
key-files:
  created:
    - lib/route/provider-types.ts
    - lib/route/ors.ts
    - lib/route/geocode.ts
    - lib/route/cache.ts
    - lib/route/simplify.ts
    - lib/route/fixtures.ts
    - lib/route/providers.ts
    - lib/route/check.ts
    - tests/fixtures/ors/geocode-ok.json
    - tests/fixtures/ors/geocode-coarse.json
    - tests/fixtures/ors/geocode-empty.json
    - tests/fixtures/ors/directions-ok.json
    - tests/fixtures/ors/directions-ferry.json
    - tests/unit/route/ors.test.ts
    - tests/unit/route/geocode.test.ts
    - tests/unit/route/cache.test.ts
    - tests/unit/route/providers.test.ts
    - tests/unit/route/check.test.ts
  modified: []
key-decisions:
  - "Geocode and directions use separate limiter keys on one 30 per minute limiter, so a burst of geocodes cannot starve routing"
  - "The geocode cache stores the raw Pelias hit; the acceptance rule runs on every read (deterministic from stored data plus declared country)"
  - "A fresh ORS route is returned with its full geometry; only the cache copy is simplified (30 m Douglas-Peucker, 5 decimals, at most 400 points)"
  - "The geocode auth mode is an OrsDeps option (default header, assumption A3) so plan 10 can flip it without touching module state"
patterns-established:
  - "runChain never throws: unavailable, no-route, null and unexpected errors all move to the next provider and end in countries_only"
requirements-completed: [FR-R-01, FR-R-02, FR-R-03]
duration: 35min
completed: 2026-11-10
---

# Phase 2 Plan 05: ORS client, caches, provider chain and checkRoute Summary

`checkRoute(input, deps)` now turns two places and a transport date into a `RouteCheckResult` through the chain live ORS (only with a key), recorded fixture, countries_only, with offline unit tests for every layer.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | ORS wrappers, geocode acceptance rule and cache store | 8e1fc55 |
| 2 | Fixture provider, provider chain and checkRoute orchestrator | f5ba1ae |

## What was done

- `ors.ts`: `orsGeocode` (structured Pelias query, 8 s timeout) and `orsDirections` (`driving-hgv` GeoJSON, `extra_info: waycategory`, `radiuses: [-1,-1]`, no `geometry_simplify`, 15 s timeout, key only in the `Authorization` header). 401, 403, 429, 5xx, timeouts, network errors and unparseable bodies become `ProviderUnavailable` with a fixed reason string (the key is never in a message); ORS codes 2009 and 2010 become `NoRoute`. Ferry flag and `ferryKm` come from waycategory bit 8 over the full geometry.
- `geocode.ts`: `acceptGeocode` (accepted layers, coarse layers rejected, confidence >= 0.3, point checked against the declared country polygon via `countryAt`, null coastal point accepted) and `geocodePlace` (cache first, found 30 days, real empty 1 day, provider errors rethrown and not stored).
- `cache.ts`: `RouteStore` with `memoryRouteStore` and `prismaRouteStore` (upsert, expired rows read as missing), `geoKey` and `routeKey`.
- `fixtures.ts`: zod fixture schema, `fixtureKey`, `loadFixtures` (missing directory gives an empty map, invalid file throws with its name) and `fixtureProvider` (no geocoding needed).
- `providers.ts`: `orsProvider` (geocode both through the cache, route cache by `routeKey`, otherwise ORS and store the simplified result with the ferry data), `runChain`, `defaultChain` (ORS first, only with a key; fixture second).
- `check.ts`: `checkRoute` (segment by polygons using declared start and end, ferry from the provider or `ferryInferred`, transit override normalised and merged with computed km, `evaluateRoute`, `input.source`) and `defaultCheckDeps` (ORS only when `env.ORS_API_KEY` is set).
- Hand-written response samples in `tests/fixtures/ors/` carry a `_note` that plan 10 replaces them with recorded ones.

## Verification

- `pnpm vitest run --project unit tests/unit/route`: 8 files, 117 tests passed (40 in the three Task 1 files).
- `pnpm test:unit`: 50 files, 612 tests passed. `pnpm lint` and `pnpm typecheck` clean.
- Acceptance greps: `ors.ts` has `radiuses`, `waycategory`, `& 8`, `AbortSignal.timeout`, no `Bearer`, no `geometry_simplify`, and no `log.` call at all; `check.ts` has `evaluateRoute(` and `segmentRoute(`; the result-has-no-geometry test serialises the result and searches for `geometry`.
- No test touches the network or the database. No live ORS call was made in this plan.

## Deviations from Plan

### Auto-fixed Issues

**1. [Interpretation] Simplification lives in `lib/route/simplify.ts`, called by the provider**
- The plan text puts simplification in `check.ts`, but the plan also says `orsProvider` stores the simplified result and the provider test must show the store write. A cycle-free layout needed the helper in its own file (`simplify.ts`) used by `providers.ts`. `check.ts` still documents it (the word `simplify` appears there) and never returns geometry.

**2. [Interpretation] `RouteProvider` interface lives in `provider-types.ts`** and is re-exported from `providers.ts`, to avoid an import cycle with `fixtures.ts`.

**3. TDD note:** Task 1 and 2 implementation and tests were written together rather than as separate failing-first commits (the plan tasks are `tdd="true"` but the plan does not require RED commits); all tests pass and were written against the behavior lists.

## Known Stubs

None. The `ors` test samples are hand-written shapes by design (plan 10 records real ones, and may tune `MIN_CONFIDENCE` and the geocode auth mode, assumptions A1 and A3).

## Threat Flags

None beyond the plan's threat model: T-02-17 to T-02-21 are mitigated and unit tested (key only in header, no error or log carries it; errors never cached; zod on every ORS body and fixture; country check on geocodes).

## Self-Check: PASSED

Files found: all eight `lib/route` modules above, five ORS samples, five test files. Commits found: 8e1fc55, f5ba1ae.
