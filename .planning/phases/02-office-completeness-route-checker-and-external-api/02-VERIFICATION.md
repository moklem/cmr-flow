---
phase: 02-office-completeness-route-checker-and-external-api
verified: 2026-11-17T17:40:00Z
status: human_needed
score: 5/5 roadmap success criteria verified (14/14 requirements satisfied in code); integration suite not re-run in this session
overrides_applied: 0
deferred:
  - truth: "POST /api/v1/cmrs (create a digital CMR from an order) and GET /api/v1/cmrs/{id}/pdf return real data"
    addressed_in: "Phase 3"
    evidence: "Phase 3 success criteria 1 ('creates a pre-filled CMR draft ... (or via API)') and 3 (A4 PDF); decision D-22 and SPEC 24.11 make these two endpoints 501 NOT_IMPLEMENTED in the standard error shape until then, and they are listed as planned in OpenAPI"
  - truth: "Webhook events cmr.issued and cmr.delivered fire"
    addressed_in: "Phase 3"
    evidence: "D-11: reserved in the catalogue and OpenAPI, fire from Phase 3 (Module A issue and delivery)"
human_verification:
  - test: "Start Postgres (docker compose, pnpm db:up) and run `pnpm test` (unit + integration), sequentially"
    expected: "All unit and integration files green (previous full gate: 105 files / 1157 tests; unit alone is 66 files / 765 tests and passes now)"
    why_human: "Docker Desktop was not running on the verification machine, so the TEST_DATABASE_URL Postgres on localhost:5433 was unreachable and the 39 integration files could not be executed in this session. They were reviewed statically only."
---

# Phase 2: Office completeness, route checker and external API Verification Report

**Phase Goal:** DSV staff can see whether a trip can run on the digital CMR alone, manage capture QR codes and watch KPIs, and DSV IT systems can pull records and receive signed events through the REST API.
**Verified:** 2026-11-17
**Status:** human_needed (all code-level checks pass; one environment-limited re-run requested)
**Re-verification:** No, initial verification
**Mode:** mvp (phase goal is not in User Story form; verified against the ROADMAP success criteria, which are the contract)

## Goal Achievement

### Observable Truths (ROADMAP success criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Each of the 10 seeded orders gets the expected verdict for its transport date (incl. Serbia 2026-11-02 case), countries from the real HGV route (live ORS or recorded fixture), always "Advisory, not legal advice" with the rules data date | VERIFIED | `lib/route/rules.ts` is a pure `evaluateRoute` (R1-R7, F1-F4, string dates, fail-closed on unknown country). `tests/unit/route/seeded-verdicts.test.ts` runs all 10 seeded orders through `checkRoute` with only the fixture provider against `fixtures/routes/*.json` (9 files; recorded from ORS `driving-hgv` on 2026-11-10, real polylines, Rotterdam-Leeds `ferry: true`) and asserts verdict, rule ids, CUSTOMS_BORDER/FERRY flags, `quality: routed`; 100006 (2026-10-30) vs 100007 (2026-11-16) differ only in verdict, transit identical. Unit suite passes (765/765). Advisory text via `legal.routeAdvisory` key rendered in `components/office/RouteTab.tsx` on every branch (also none/unreadable) with the oldest `checkedOn` date; API result carries `advisory: 'Advisory, not legal advice'`. |
| 2 | Back-office user can edit transit list, override is audited, verdict recomputed; `POST /api/v1/route-check` returns same result statelessly | VERIFIED | `lib/route/record.ts` `applyTransitOverride`/`resetTransitOverride` write a hash-chained `route_override` event plus `routeCheck`/`routeVerdict` projection through `mutate()` (no version, no webhook); endpoint `app/api/internal/office/cmrs/[id]/route/route.ts` (office auth, CSRF, zod). Reason optional after commit 80a5eba (schema allows `''`, only >200 chars refused; test asserts `reason: ''`). `RouteOverride.tsx` UI. `lib/api/v1/route-check.ts` calls the same `checkRoute`, writes no record/event (integration test "writes no record, event, version or order"), 422 `UNKNOWN_COUNTRY` for bad codes. |
| 3 | Clerk can open a printable A4 sheet of capture QR codes in four languages and see a KPI header (records today, median minutes capture-to-approval, open reviews by flag) | VERIFIED | `/capture-links` (clerk view, admin create/revoke, sidebar link still present beside the new `/arrivals`) and `/capture-links/[token]/print` render `CaptureSheet` (110 mm QR, error correction M, 2x2 blocks EN/DE/NL/PL from `messages/*/captureSheet.json`, all four files present with real translations). `/s/[token]` capture-link flow still exists. `lib/office/kpi.ts` (Europe/Berlin day, median of decidedAt-capturedAt over today's approvals, open reviews grouped by flag via `unnest`) feeds `KpiStrip` at the top of the inbox with `AutoRefresh`. The quick task arrival workflow did not remove or break any of this. |
| 4 | Bearer API key reads orders, CMRs, versions, files, events, verification via `/api/v1`, approves/rejects, consistent error shapes; OpenAPI 3.1 at `/api/v1/openapi.json`, docs at `/api-docs` | VERIFIED | 16 route files under `app/api/v1`, all via `defineRoute({auth:'api'})` (`requireApiKey`: sha256 lookup, single 401 message, per-key and failed-auth rate limits, revoked keys refused). Read: orders, cmrs list (changes feed, cursor), cmr full, versions, events, files, verify. Write: approve/reject use the clerk kernel path with `api_client` actor (blocking flags still refuse, D-13), orders upsert, route-check, webhooks POST/GET/DELETE, plus the post-plan `POST /arrivals`. Errors always `{error:{code,message,details?}}` via `errorResponse`. `buildDocument()` uses `OpenApiGeneratorV31` (`openapi: '3.1.0'`) with 19 registered paths; `/api/v1/openapi.json` served; `/api-docs` uses bundled `@scalar/api-reference-react` (no CDN). Only `POST /cmrs` and `GET /cmrs/{id}/pdf` are 501 (see Deferred). |
| 5 | Registered webhook receives HMAC-signed `cmr.approved`/`cmr.needs_review` with `podStatus`, `dsvOrderId`, `origin`, `captureMoment`, `podComplete`; failed deliveries retry on app schedule; every attempt in delivery log | VERIFIED | Kernel outbox (`lib/cmr/service.ts`, `review.ts`, `decide.ts`, `pipeline.ts`) writes `WebhookDelivery` with exact body in the same transaction; `buildEventBase` allow-list includes all five FR-X-02 fields. `lib/webhooks/sign.ts` = `t=<unix>,v1=<hmac_sha256(secret, t.body)>`; `send.ts` signs at send time, never follows redirects, socket-level SSRF lookup; `dispatch.ts` compare-and-set claim, SSRF re-check, attempt row + delivery update in one transaction, next attempt enqueued with `startAfter` from `RETRY_SCHEDULE_S = [60,120,240,480,960,1920]`; `sweepDeliveries` wired into the one-minute sweep handler; `webhook` queue has a registered worker with `retryLimit 0` (`updateQueue` enforced). Delivery log page `/admin/integrations` (admin only) lists attempts via `WebhookAttempt`. |

**Score:** 5/5 truths verified.

### Deferred Items

| # | Item | Addressed In | Evidence |
|---|------|--------------|----------|
| 1 | `POST /api/v1/cmrs` and `GET /api/v1/cmrs/{id}/pdf` are 501 `NOT_IMPLEMENTED` | Phase 3 | Decision D-22, SPEC 24.11; Phase 3 criteria 1 ("or via API") and 3 (A4 PDF) |
| 2 | `cmr.issued`, `cmr.delivered` do not fire (reserved) | Phase 3 | D-11; Module A issue/delivery lives in Phase 3 |

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `lib/route/rules.ts`, `types.ts`, `schema.ts` | Pure engine | VERIFIED | 157 lines, no I/O, no country literals (grep clean); lists from `data/*.json` via `rules-data.ts` |
| `lib/route/{ors,geocode,cache,providers,fixtures,borders,sampler,simplify,check,record}.ts` | Pipeline | VERIFIED | ORS `driving-hgv/geojson`, `extra_info: ['waycategory']`, bit-8 ferry test, 7-day route TTL, GeoCache incl. negative entries, single-pass 1 km sampler, per-part border index, Douglas-Peucker simplify, provider chain ORS then fixture then `countries_only` |
| `data/ecmr-parties.json`, `eu-members.json`, `route-rules-meta.json`, `data/borders/` | Rules as data with `checkedOn` and sources | VERIFIED | meta has version, checkedOn, staleAfterDays, eftiFrom, sources |
| `fixtures/routes/*.json` (9) | Recorded real ORS routes | VERIFIED | provider `ors`, profile `driving-hgv`, geometry LineStrings, recordedAt 2026-11-10 |
| `lib/api/**`, `app/api/v1/**` | REST API | VERIFIED | see criterion 4 |
| `lib/api/v1/spec/*`, `app/api-docs` | OpenAPI + docs UI | VERIFIED | 3.1.0 from zod |
| `lib/webhooks/*`, `lib/jobs/handlers/{webhook,route,sweep}.ts` | Dispatcher + workers | VERIFIED | registered in `lib/jobs/start.ts` |
| `lib/office/{kpi,capture-links,capture-sheet}.ts`, `components/office/{KpiStrip,CaptureSheet,RouteTab,RouteOverride}.tsx`, `app/(office)/{capture-links,admin/integrations}` | Office UI | VERIFIED | wired to real DB queries |
| `docs/API.md`, SPEC 24.11 | Docs and decisions | VERIFIED | present, updated for D-22 and arrivals |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| extract worker | route check | `enqueueRouteCheck` -> `scheduleRouteCheck` -> `route` queue -> `routeHandler` -> `runRouteCheck` | WIRED | only when record has an order (D-05/D-23) |
| office order link / edit | route check | `order/route.ts`, `edit/route.ts` call `scheduleRouteCheck(..., 'linked')` | WIRED | enqueue never fails the action |
| route override UI | audit chain | `route` endpoint -> `applyTransitOverride` -> `mutate()` `route_override` event | WIRED | |
| kernel mutate/createCmr | webhook outbox -> dispatcher | outbox rows -> `webhook` queue -> `dispatchDelivery`; sweep re-enqueues lost jobs | WIRED | |
| inbox | KPI strip | `loadKpis()` in `inbox/page.tsx` -> `KpiStrip` + `AutoRefresh` | WIRED | |
| `/api-docs` | openapi.json | Scalar `url: '/api/v1/openapi.json'` | WIRED | |
| API approve/reject | review kernel | `approveRecord(..., kind:'api_client')` | WIRED | |

### Data-Flow Trace (Level 4)

| Artifact | Data | Source | Real data | Status |
|----------|------|--------|-----------|--------|
| `KpiStrip` | `kpis` | `loadKpis` Prisma count/findMany + raw SQL | yes | FLOWING |
| `RouteTab` | `routeCheck` | `CmrRecord.routeCheck` written by `runRouteCheck`/override via kernel projection | yes | FLOWING |
| Capture links list / sheet | links, token | `listCaptureLinks` / `prisma.captureLink` | yes | FLOWING |
| `DeliveryLog` | deliveries + attempts | `listDeliveries` Prisma | yes | FLOWING |
| API read endpoints | records | `lib/api/v1/queries.ts` Prisma + allow-list serializers | yes | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Lint | `pnpm lint` | exit 0 | PASS |
| Typecheck | `pnpm typecheck` | exit 0 | PASS |
| Unit suite | `pnpm test:unit` | 66 files, 765 tests passed (incl. seeded-verdicts, rules, sampler, borders, sign, schedule, ssrf, openapi, kpi, capture-sheet, legal-labels) | PASS |
| Integration suite | `pnpm test` | global setup failed: ECONNREFUSED localhost:5433 (Docker Desktop not running) | SKIPPED (environment) |
| Playwright e2e, `pnpm build` | not run per instructions | n/a | SKIPPED |

Step 7b/7c: no phase-declared `probe-*.sh` scripts exist for this phase (not a migration/tooling phase); no probes to run.

### Requirements Coverage

| Requirement | Description | Status | Evidence |
|-------------|-------------|--------|----------|
| FR-R-01 | ORS geocoding, cached, `countries_only` fallback | SATISFIED | `geocode.ts`, `cache.ts` (GeoCache, incl. empty), `check.ts` fallback; `tests/unit/route/geocode.test.ts`, `providers.test.ts`, `route-check.test.ts` |
| FR-R-02 | HGV route, `waycategory`, simplified geometry, 7-day cache | SATISFIED | `ors.ts`, `simplify.ts`, `ROUTE_TTL_MS`; `ors.test.ts`, `cache.test.ts` |
| FR-R-03 | Countries crossed from Natural Earth, per-part bbox, 1 km sampler, transit >= 2 km | SATISFIED | `borders.ts`, `sampler.ts`; `borders.test.ts`, `sampler.test.ts`, seeded verdicts |
| FR-R-04 | Editable transit list, audited override, recomputed verdict | SATISFIED | `record.ts`, `RouteOverride.tsx`, `office-route-endpoint.test.ts`, e2e `route-tab.spec.ts` |
| FR-R-06 | Advisory + data date always shown | SATISFIED | `RouteTab.tsx` all branches, `legal.routeAdvisory` (EN, DE; NL/PL fall back to EN by design), API `advisory` field |
| FR-R-07 | Stateless `POST /api/v1/route-check` | SATISFIED | route + handler + `api-route-check.test.ts` |
| FR-R-08 | Pure engine, 10 seeded verdicts + Serbia as tests | SATISFIED | `rules.test.ts`, `seeded-verdicts.test.ts` |
| FR-O-05 | Capture QR page + A4 sheet in 4 languages | SATISFIED | see criterion 3 (still true after the arrival workflow); `capture-sheet.test.ts`, e2e `capture-sheet.spec.ts` |
| FR-O-06 | KPI header | SATISFIED | `kpi.ts`, `KpiStrip.tsx`, `kpi.test.ts` (unit + integration) |
| FR-API-01 | Bearer sha256 keys, error shape | SATISFIED | `auth.ts`, `keys.ts`, `errors.ts`, `api-auth.test.ts` |
| FR-API-02 | Endpoint set | SATISFIED (2 deferred) | all endpoints present; `POST /cmrs` and `/pdf` 501 by accepted D-22, Phase 3 |
| FR-API-03 | Signed webhooks, schedule, delivery log | SATISFIED | `lib/webhooks/*`, `webhook-dispatch.test.ts`, `webhook-events.test.ts`, `sign.test.ts`, `schedule.test.ts`, `ssrf.test.ts` |
| FR-API-04 | OpenAPI 3.1 from zod + docs UI | SATISFIED | `spec/build.ts`, `openapi.test.ts`, e2e `api-docs.spec.ts` |
| FR-X-02 | `podStatus` on orders; enriched payloads | SATISFIED | `pod-recompute.ts`, `events.ts` `buildEventBase`, `pod-status.test.ts` |

No orphaned requirements: every Phase 2 ID in REQUIREMENTS.md traceability appears in the plans.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| lib, app, components, scripts, prisma, i18n | n/a | TBD/FIXME/XXX | none | grep clean |
| same + office UI | n/a | TODO/HACK/placeholder/coming soon | none | grep clean |
| legal wording | n/a | forbidden phrases | none | `legal-labels.test.ts` scans app/lib/components/messages and passes; route output labelled advisory |

### Documentation inconsistencies (info, not goal blockers)

- `.planning/ROADMAP.md` progress table still says "16/17, In progress" and the Phase 2 checkbox on line 13 is unchecked, while the plan list says 17/17 executed.
- `.planning/REQUIREMENTS.md` still shows all 14 Phase 2 requirement boxes unchecked and traceability "Pending". The orchestrator should tick them on phase completion.
- SPEC 13 names the `GET /cmrs` filter `orderId`; the implementation filters by `dsvOrderId` (the external identifier). Minor, API.md documents the actual parameter.

### Human Verification Required

### 1. Run the integration suite against Postgres

**Test:** `pnpm db:up` then `pnpm test` (vitest unit + integration, sequential).
**Expected:** all files green; the last recorded full gate was 105 files / 1157 tests after the final code commit (arrival workflow), unit alone now 66 files / 765 tests.
**Why human:** Docker was not running here, so the 39 integration files (route recorder, webhook dispatch/outbox, API write/read, KPI, capture links, POD status) could not be executed by the verifier; they were read for substance (assertions are real, not placeholders) but not run.

The user's own visual check on the Render deployment ("everything works") covers the visual and live-system side and is not repeated here.

### Gaps Summary

No gaps. All five ROADMAP success criteria and all 14 requirement IDs are backed by implemented, wired code with data flowing from real queries or recorded real ORS routes. The two 501 endpoints and two reserved events are explicit, documented, accepted deferrals into Phase 3. The only open item is environmental: the integration suite could not be re-run in this session.

---

_Verified: 2026-11-17_
_Verifier: Claude (gsd-verifier)_
