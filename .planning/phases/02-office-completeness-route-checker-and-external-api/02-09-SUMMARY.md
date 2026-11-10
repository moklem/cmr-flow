---
phase: 02-office-completeness-route-checker-and-external-api
plan: 09
subsystem: route
tags: [route-checker, kernel, pg-boss, audit, override, office-api]
requires:
  - phase: 02-03
    provides: ProjectionPatch routeCheck and routeVerdict, mutate() without a version for projection-only plans
  - phase: 02-05
    provides: checkRoute, defaultCheckDeps, prismaRouteStore, provider chain
  - phase: 02-07
    provides: the retryLimit 0 / updateQueue queue pattern and the handler style
provides:
  - lib/route/record.ts with loadCheckInput, runRouteCheck, applyTransitOverride, resetTransitOverride, scheduleRouteCheck
  - route queue worker (routeHandler) registered in start.ts, queue options re-applied with updateQueue
  - triggers: extract handler, order link route, edit route (when the order link changes)
  - POST /api/internal/office/cmrs/{id}/route (rerun, override, reset)
affects: [02-10, 02-15, 02-16]
tech-stack:
  added: []
  patterns: ["network before mutate(), decision under the row lock re-checks the inputs it used and the whole computation is repeated (max 3 rounds) when they changed", "advisory results are projection plus audit event only: no version, no webhook, no job, no review decision"]
key-files:
  created:
    - lib/route/record.ts
    - lib/jobs/handlers/route.ts
    - app/api/internal/office/cmrs/[id]/route/route.ts
    - tests/integration/route-check.test.ts
    - tests/integration/route-job.test.ts
    - tests/integration/office-route-endpoint.test.ts
  modified:
    - lib/jobs/handlers/extract.ts
    - lib/jobs/queues.ts
    - lib/jobs/start.ts
    - app/api/internal/office/cmrs/[id]/order/route.ts
    - app/api/internal/office/cmrs/[id]/edit/route.ts
    - vitest.config.ts
key-decisions:
  - "The decision function under the lock compares orderId, currentVersion and the stored override with what the check was computed from; on a mismatch it writes nothing and the check is recomputed (stale-input guard), so a relink or edit during an ORS call can never store a result for the wrong order"
  - "Reset with no stored check at all answers 409 NO_ROUTE_CHECK (nothing to reset); reset with a stored check but no override writes nothing and returns changed false"
  - "The integration vitest project pins ORS_API_KEY to an empty string so a started worker or default deps can never reach OpenRouteService with the real key from .env"
patterns-established:
  - "scheduleRouteCheck never throws: enqueue on the route queue with singletonKey cmrId:trigger:orderId (5 s), fallback is a detached in-process run with logged failures"
requirements-completed: [FR-R-01, FR-R-02, FR-R-03, FR-R-04]
duration: 55min
completed: 2026-11-10
---

# Phase 2 Plan 09: Route check stored on records, queue job, triggers and override endpoint Summary

A route check now runs by itself after an order is linked (done extraction, hand link, or an order-changing edit) in its own short pg-boss job, is stored on the record through the kernel as a hash-chained `route_checked` event, and can be re-run, overridden (audited `route_override`) and reset by a clerk over an office endpoint, without ever creating a version, a webhook or reopening an approval.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Route recorder with input loading, kernel write, override and reset | 93ec750 |
| 2 | Route queue job and the triggers after extraction, order link and office edit | 0ecbfd2 |
| 3 | Office route endpoint (rerun, override, reset) | 94aa52e |

## What was done

- `lib/route/record.ts`: `loadCheckInput` (order places, UTC pickup date and flags, source `order`; unlinked: current version places, printed `YYYY-MM-DD` date else capture date, ADR from goods lines, source `cmr`; missing country or no data gives 409 NO_ROUTE_INPUT). `runRouteCheck`, `applyTransitOverride` and `resetTransitOverride` share one `execute` core: plain reads, `checkRoute` outside any transaction, one `mutate()` whose plan has events and the `routeCheck`/`routeVerdict` projection only. Automatic triggers write nothing when the result equals the stored one (evaluatedAt ignored), Re-run always writes. Overrides survive a re-run until reset. `scheduleRouteCheck` only enqueues (singleton key `cmrId:trigger:orderId`, 5 s, retryLimit 1) and falls back to a detached run.
- Override validation happens before any network call: regex and known-country list (422 UNKNOWN_COUNTRY with the codes in `details`), trimmed reason 3 to 200 characters (422 REASON_REQUIRED), upper-cased and de-duplicated.
- `lib/jobs/handlers/route.ts`: zod payload, `runRouteCheck` in try/catch, every error logged with `summarizeError` and swallowed, bad payloads dropped. `queues.ts` creates the route queue with `{expireInSeconds: 60, retryLimit: 1}` and re-applies it with `updateQueue` (like webhook); `start.ts` registers the handler (concurrency 1).
- `extract.ts` calls `scheduleRouteCheck(cmrId, 'extracted', orderId)` after a `done` outcome, in its own try/catch outside the extraction try/catch (it cannot reach `failExtraction`), and never imports `runRouteCheck`. The order link route enqueues `linked` when `changed`; the edit route reads `orderId` before and after `editFields` and enqueues `linked` only when it differs (exact auto-match gained, or match lost). No `after()` is used.
- `POST /api/internal/office/cmrs/{id}/route`: `auth: 'office'`, `csrf: true`, discriminated union on `action`; returns `{routeCheck, routeVerdict, changed}` with `Cache-Control: no-store`; exports only `POST` and `runtime`.

## Verification

- `route-check` 18 tests (input loading, kernel write without version/webhook, equal-result no-op, rerun, override on an approved record, 422 paths with zero provider calls, override survives re-run, reset audited, second reset writes nothing, plus `prismaRouteStore` round trip, expiry and a whole check served from Postgres cache rows without any fetch), `route-job` 11 tests, `office-route-endpoint` 7 tests: all pass; `verifyRecord` is valid after every write.
- Regression: `extract-pipeline`, `office-edit`, `sweeper` pass together with the new files (67 tests in that run); `tests/unit/kernel-guard.test.ts` passes (only `mutate` writes records).
- `pnpm lint`, `pnpm typecheck` and `pnpm build` clean (the build lists the new route). Acceptance greps: `grep -n "version:\|webhooks:" lib/route/record.ts` finds nothing; `lib/jobs/handlers/extract.ts` has `scheduleRouteCheck` and no `runRouteCheck`; both link and edit routes contain `scheduleRouteCheck` and import no `after`; `queues.ts` contains `updateQueue(QUEUES.route`.
- No test touched the network and no live ORS call was made (providers are fakes, `defaultCheckDeps` is mocked where handlers run, and the integration project now pins `ORS_API_KEY` empty).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical functionality] Stale-input guard under the row lock**
- **Found during:** Task 1 design
- **Issue:** the plan only asks for an equality re-check under the lock. An ORS call takes seconds, during which a relink, edit or override can change what the check was computed from; storing the result then would attach a check for the old order (the A to B to A case in the plan explicitly cares about the final order winning).
- **Fix:** the decision compares `orderId`, `currentVersion` and the stored override with the snapshot taken before the network call; on a mismatch it returns null and `execute` recomputes (at most 3 rounds, then 409 ROUTE_CHECK_CONFLICT).
- **Files modified:** `lib/route/record.ts`
- **Commit:** 93ec750

**2. [Rule 3 - Blocking/safety] Integration project pins `ORS_API_KEY` empty**
- **Found during:** Task 2
- **Issue:** `extract-pipeline.test.ts` starts real workers; with the route queue now having a handler, a started worker would call `defaultCheckDeps()` and, with the developer's real key loaded by dotenv from `.env`, reach live OpenRouteService (a rule of this plan is offline tests).
- **Fix:** `env: { ORS_API_KEY: '' }` on the integration project in `vitest.config.ts` (dotenv never overrides a set value), so the chain falls back to recorded fixtures.
- **Files modified:** `vitest.config.ts`
- **Commit:** 0ecbfd2

**3. [Interpretation] Reset with no stored check answers 409 NO_ROUTE_CHECK**
- The plan only says that resetting without an override writes nothing; with no stored result at all there is no result to return, so this case is an explicit 409 rather than a hidden network call.

**4. [Interpretation] `scheduleRouteCheck` has an optional third argument `orderId`** (the plan's behavior text shows two arguments, its action text three); callers pass the order for the singleton key.

## Known Stubs

None.

## Threat Flags

None. T-02-41 to T-02-46 are mitigated as planned: zod regex at the route plus `iso2Schema` and `loadIsoCountries()` (422), hash-chained `route_override` events including reset, route events never touch review status, versions or webhooks (tested on an approved record), the check runs in its own queue job with errors swallowed (worst case about 31 s under the 60 s expiry), `auth: 'office'` plus `csrf: true`.

## Notes for later plans

- Plan 10 records the live routes; until then a deployment without `ORS_API_KEY` answers from fixtures or `countries_only`. In the Playwright run the app server inherits the real key, so an extraction that matches an order will make one live ORS check there (cached for 7 days afterwards).
- Plan 15 (Route check tab) can POST the three actions to `/api/internal/office/cmrs/{id}/route` and read the stored `routeCheck` (including `override {transit, reason, by, at}`) from the record. The inbox chip reads `routeVerdict`.
- `route_checked` payload: trigger, verdict, quality, provider, start, end, transit codes, ferry, rulesVersion, resultSha256. `route_override` payload: `{transit, reason, previous}`, reset has `transit: null, reason: null`.
- The known `seed.test.ts` "is idempotent" flake was not exercised (only the relevant integration files were run in this plan).

## Self-Check: PASSED

Files found: lib/route/record.ts, lib/jobs/handlers/route.ts, app/api/internal/office/cmrs/[id]/route/route.ts, tests/integration/route-check.test.ts, route-job.test.ts, office-route-endpoint.test.ts. Commits found: 93ec750, 0ecbfd2, 94aa52e.
