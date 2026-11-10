---
phase: 02-office-completeness-route-checker-and-external-api
plan: 02
subsystem: route
tags: [route-checker, rules-engine, turf, natural-earth, zod]
requires:
  - phase: 02-01
    provides: Turf packages, EU_TRANSIT_OK and RULES_STALE_DAYS env settings
provides:
  - evaluateRoute pure rules engine (R1-R7, F1-F4)
  - zod schemas for RouteInput and RouteCheckResult (zod-only, reusable by OpenAPI)
  - single-pass 1 km sampler and per-part border index with segmentRoute
  - English reason and flag texts for the API
  - routeAdvisory legal key (EN, DE)
affects: [02-03, 02-04, 02-05, 02-09, 02-11]
tech-stack:
  added: []
  patterns: ["engine inputs (dates, lists, clock) all injected, YYYY-MM-DD string comparison only", "fail closed: a country must be in knownCountries to count as party or EU"]
key-files:
  created:
    - lib/route/schema.ts
    - lib/route/types.ts
    - lib/route/rules.ts
    - lib/route/rules-data.ts
    - lib/route/reason-text.ts
    - lib/route/sampler.ts
    - lib/route/borders.ts
    - tests/unit/route/rules.test.ts
    - tests/unit/route/sampler.test.ts
    - tests/unit/route/borders.test.ts
  modified:
    - lib/data/loaders.ts
    - data/route-rules-meta.json
    - lib/legal/labels.ts
    - messages/en/legal.json
    - messages/de/legal.json
    - tests/unit/legal-labels.test.ts
key-decisions:
  - "oldestCheckedOn lives in rules.ts (not rules-data.ts) so the engine module imports nothing with I/O or env"
  - "Endpoint reasons are emitted once per distinct country, transit entries equal to start/end and duplicates are ignored"
requirements-completed: [FR-R-03, FR-R-06, FR-R-08]
duration: 25min
completed: 2026-11-10
---

# Phase 2 Plan 02: Route rules engine, sampler and country segmentation Summary

Pure `evaluateRoute` (R1-R7, F1-F4, string date logic, fail-closed) plus a single-pass 1 km sampler and per-polygon-part border index that turns a route polyline into ordered country segments, all unit-tested with no network, database or fixtures.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Rules engine, schemas, rules data builder, English texts, advisory legal key | dd44b50 |
| 2 | Single-pass sampler and per-part border index with segmentation | b22058d |

## What was done

- `lib/route/schema.ts` imports only `zod` (no `z.preprocess`); `types.ts` infers the types and defines `RulesData`. `eftiFrom` is now rules data in `data/route-rules-meta.json` and in `routeRulesMetaSchema` (default 2027-07-09); the stale "arrives in Phase 2" note was replaced.
- `evaluateRoute`: party test `inForceDate <= transportDate` on strings; R2 replaces R1 for a future party; R3 is DIGITAL_OK unless `euTransitOk` is false; verdict is the maximum; F3 compares whole days from the oldest of the three `checkedOn` dates using `Date.UTC` only; F4 needs date >= eftiFrom and every country in the EU. `buildRulesData`/`loadRulesData` inject today, the clock and env (`EU_TRANSIT_OK`, `RULES_STALE_DAYS`) only when options omit them.
- Tests cover DSV-RD-2026-100001 to 100010, Zagreb HR to Vienna AT, transit BA (R4), the four Serbia dates against both a hand-built list and the real data files, fail-closed cases, F3/F4 boundaries and the English texts. All SPEC 19 expectations hold against the real `data/ecmr-parties.json` (CH and GB are parties; BE is absent), so no data-verification item arose.
- `sampleRoute` walks once (a 25,000-vertex route runs in well under a second in the test); `buildBorderIndex` creates one record per polygon part; `segmentRoute` uses the declared start/end, absorbs null runs under 2 km, reports `seaKm`, `longestSeaRunKm` and a `ferryInferred` hint (longest sea run >= 10 km) and lists transit countries at >= 2 km in first-appearance order. The real Natural Earth test confirms Duisburg to Lille gives transit NL, BE with BE >= 2 km, and every party and EU country is present in the index.
- `ROUTE_ADVISORY_EN`, `routeAdvisoryKey()` and `routeAdvisory` in EN and DE legal messages; the forbidden-phrase scan still passes.

## Verification

- `pnpm vitest run --project unit tests/unit/route tests/unit/legal-labels.test.ts`: all pass (56 route tests plus the legal-label tests).
- `pnpm test:unit`: 42 files, 519 tests pass. `pnpm lint` and `pnpm typecheck` clean.
- Acceptance greps: no `new Date(` and no `'BE'` literal in `lib/route/rules.ts`; `lib/route/schema.ts` has a single import (`zod`); no `turf/along` or `turf/length` under `lib/route`; `loadBorderIndex()` appears only as a definition.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Floating point duplicate at the end of the sampler**
- **Found during:** Task 2 (RED/GREEN run)
- **Issue:** When the total length equalled a whole number of steps up to rounding noise, the final coordinate was appended as a second sample a few millimetres after the last emitted one.
- **Fix:** A final coordinate within 1e-6 km of the last sample replaces it instead of being appended (still "ends exactly at the last coordinate").
- **Files modified:** `lib/route/sampler.ts`
- **Commit:** b22058d

**2. Fail-closed strictness (interpretation, not a deviation of intent)**: the plan text says a code missing from `knownCountries`, parties and euMembers fails closed. The engine requires membership in `knownCountries` for a code to count as a party or EU member at all, which is the stricter reading and equals the plan whenever the data is a subset of Natural Earth (asserted in `borders.test.ts`).

## Known Stubs

None.

## Threat Flags

None. No network, file or schema surface was added beyond the pure modules.

## Self-Check: PASSED

Files found: lib/route/{schema,types,rules,rules-data,reason-text,sampler,borders}.ts and the three test files under tests/unit/route. Commits found: dd44b50, b22058d.
