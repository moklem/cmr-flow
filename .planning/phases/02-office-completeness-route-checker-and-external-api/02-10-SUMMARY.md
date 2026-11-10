---
phase: 02-office-completeness-route-checker-and-external-api
plan: 10
subsystem: route
tags: [route-checker, openrouteservice, fixtures, recording, geocode]
requires:
  - phase: 02-02
    provides: evaluateRoute rules engine, segmentRoute, border index
  - phase: 02-05
    provides: ORS wrappers, geocode acceptance rule, fixture provider, checkRoute
provides:
  - scripts/record-routes.ts and pnpm routes:record (pure helpers buildFixture, assertExpectations, checkBudget)
  - nine recorded real driving-hgv route fixtures under fixtures/routes
  - two live Pelias geocode samples
  - seeded-verdicts test proving all 10 SPEC 19 verdicts against real routes
  - live-verified ORS client (assumptions A1, A2, A3, A9 resolved)
affects: [02-11, 02-15]
tech-stack:
  added: []
  patterns: ["recorded real third-party responses as fixtures, never synthesised", "weak geocode answers retried once through free-text locality search"]
key-files:
  created:
    - scripts/record-routes.ts
    - fixtures/routes/*.json (9 files) and .gitkeep
    - tests/fixtures/ors/live-geocode-antwerp.json
    - tests/fixtures/ors/live-geocode-poznan.json
    - tests/unit/route/record-script.test.ts
    - tests/unit/route/fixtures-budget.test.ts
    - tests/unit/route/seeded-verdicts.test.ts
  modified:
    - lib/route/ors.ts
    - lib/route/geocode.ts
    - tests/unit/route/ors.test.ts
    - tests/unit/route/geocode.test.ts
    - package.json
    - playwright.config.ts
key-decisions:
  - "Fixture files are formatted with one coordinate pair per line (about 20 bytes per vertex), simplified at 0.0003 degrees with at most 2500 vertices, so every file is far below the 150 KB budget"
  - "The recorder also checks that the simplified line yields the same transit countries as the full response before writing"
  - "A weak structured geocode (empty or coarse layer) is retried once via /geocode/search with boundary.country and layers=locality"
requirements-completed: [FR-R-02, FR-R-03]
duration: 40min
completed: 2026-11-10
---

# Phase 2 Plan 10: Recorded HGV route fixtures and seeded verdicts Summary

`pnpm routes:record` called the live OpenRouteService once per distinct place pair of the ten seeded orders and committed nine simplified HGV routes; a fixture-only test now returns the SPEC 19 verdict and flags for all ten seeded orders with countries taken from the recorded real routes.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Record script with tested pure helpers and fixture budget test | 430182a |
| 2 | Live recording (automatic, key already in `.env`): ORS fixes found on the way | 3c6dca9 (fix), 945bdc5 (fixtures and samples) |
| 3 | Seeded-verdicts test against the recorded routes | e3fa8c7 |
| - | Playwright web server pins ORS_API_KEY empty (deviation, Rule 2) | 0c77b9a |

## What was recorded

| Orders | Pair | Distance | Ferry flag | Transit (full geometry) |
|--------|------|----------|------------|-------------------------|
| 100001 | Antwerp BE to Nuremberg DE | 624.6 km | no | NL 27 km |
| 100002 | Hamburg DE to Poznan PL | 550.8 km | no | none |
| 100003 | Rotterdam NL to Leeds GB | 772.6 km | yes, 42 km (shuttle/ferry bit 8) | BE 162 km, FR 57 km |
| 100004 | Stuttgart DE to Zurich CH | 215.7 km | no | none |
| 100005 | Lyon FR to Barcelona ES | 638.4 km | no | none |
| 100006, 100007 | Budapest HU to Belgrade RS | 377.2 km | no | none |
| 100008 | Duisburg DE to Lille FR | 302.6 km | no | NL 75 km, BE 166 km |
| 100009 | Linz AT to Ljubljana SI | 410.4 km | no | none |
| 100010 | Cologne DE to Munich DE | 581.6 km | no | none |

All nine expectations of the script passed without `--force`. The seeded-verdicts test (16 tests) passes: 100001 PRINT_REQUIRED R1; 100002 DIGITAL_OK; 100003 DIGITAL_OK with CUSTOMS_BORDER and FERRY; 100004 DIGITAL_OK with CUSTOMS_BORDER; 100005 PRINT_RECOMMENDED R7; 100006 PRINT_REQUIRED R2 with CUSTOMS_BORDER; 100007 DIGITAL_OK with CUSTOMS_BORDER; 100008 DIGITAL_OK with R3 for BE (BE transit 166 km, so well above the 2 km floor); 100009 PRINT_RECOMMENDED R6; 100010 PRINT_RECOMMENDED R5. No verdict differed from SPEC 19 for a route reason.

## Assumptions resolved (live checks)

- **A1 (geocode confidence/layers): partly wrong, fixed.** The `layer`, `confidence` and `country_a` fields are as assumed and the Poznan sample (layer locality, confidence 0.6) is accepted by the unchanged rule. But Pelias does not fall back from an unknown street to the city: the structured query for the invented Antwerp street returned the country centroid (layer country, confidence 0.1, match_type fallback), and the structured endpoint only knows local names (Antwerpen, Koeln work; Antwerp, Cologne, Nuremberg return the country). The free-text endpoint `/geocode/search?text=<city>&boundary.country=<iso2>&layers=locality` resolves all English names used by the seed (confidence 1). `orsGeocode` now retries a null or coarse answer once through that endpoint (a second call, only on a weak first answer; `geocodePlace` caches the final result). `MIN_CONFIDENCE` 0.3 is unchanged. The Antwerp sample is kept as the recorded coarse-layer case and the Poznan sample as the accepted case; both are used in tests.
- **A2 (`radiuses: [-1, -1]`): confirmed.** ORS accepts the body (HTTP 200).
- **A3 (geocode auth): header works, default unchanged.** Authorization header returned 200 for geocoding (query `api_key` also works); `DEFAULT_GEOCODE_AUTH` stays `header`.
- **A9 (waycategory indices): confirmed.** Rotterdam to Leeds gives `ferryKm` 42 km computed over the full-geometry index ranges, consistent with the Eurotunnel shuttle length, and bit 8 sets the ferry flag as expected. The Duisburg to Lille, Hamburg to Poznan etc. routes correctly report no ferry.
- **New finding (not an assumption):** the directions `geojson` endpoint answers HTTP 406 to `Accept: application/json`. `orsDirections` now sends `Accept: application/geo+json, application/json` (test added).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Directions request got 406**
- **Found during:** Task 2 dry run
- **Fix:** Accept header `application/geo+json, application/json` in `lib/route/ors.ts`, header assertion in `tests/unit/route/ors.test.ts`.
- **Commit:** 3c6dca9

**2. [Rule 1 - Bug] Geocoding failed for English city names and unknown streets (A1)**
- **Found during:** Task 2 (Antwerp and Cologne rejected as coarse layer)
- **Fix:** One retry through free-text locality search (see A1 above) in `lib/route/ors.ts`; `COARSE_LAYERS` moved there and re-exported from `geocode.ts`; three retry tests plus acceptance tests on both live samples. The existing test "caches a real not-found" now expects 2 provider calls on the first lookup (the retry) and still none on the second; the assertion about caching was kept.
- **Commit:** 3c6dca9

**3. [Rule 2 - Missing critical functionality] Playwright server inherited the real ORS key**
- **Fix:** `ORS_API_KEY: ''` in the Playwright `webServer.env` (as vitest integration already does), so e2e uses fixtures and burns no quota.
- **Commit:** 0c77b9a

**4. [Interpretation] Task 2 ran automatically** with the key already in `.env` (user pre-approved); steps 1, 2 and 5 of the human checklist (sign-up, `.env`, Render variable) were skipped as instructed. Setting `ORS_API_KEY` on Render is still to be done before the hosted demo routes live.

**5. [Interpretation] Samples are written by capturing the raw response body** inside the script (a fetch wrapper), so no extra live calls were made for `--save-samples`. Orders 100001 and 100010 were re-recorded with `--only` after the geocode fix; the first full run wrote the other seven.

## Quota use

About 30 geocode and 12 directions calls in total (including the two dry runs and the debugging curls), far below the daily free limits. No 429 was seen.

## Known Stubs

None.

## Threat Flags

None. T-02-47: the key was read only from `.env` and never printed; a scan of the tracked tree and recent commits for its first 12 characters found nothing, and the fixture test also rejects authorization/api_key text in fixture files. T-02-48: the script asserts BE transit (100008) and the ferry flag (100003) before writing, the seeded-verdicts test pins all ten verdicts, files are schema-validated and size-budgeted (largest file well below 150 KB, folder about 160 KB on disk).

## Verification

- `pnpm vitest run --project unit tests/unit/route`: 11 files, all pass; `pnpm test:unit`: 58 files, 710 tests pass; `pnpm lint` and `pnpm typecheck` clean.
- `grep -ci synthetic scripts/record-routes.ts` is 0; `fixtures/routes` holds 9 JSON files.
- Not run: integration and e2e suites (no change to code they exercise besides the empty ORS key pin in Playwright); the known `seed.test.ts` flake was not encountered.

## Self-Check: PASSED

Files found: scripts/record-routes.ts, 9 fixtures in fixtures/routes, two live geocode samples, three new unit test files. Commits found: 430182a, 3c6dca9, 945bdc5, e3fa8c7, 0c77b9a.
