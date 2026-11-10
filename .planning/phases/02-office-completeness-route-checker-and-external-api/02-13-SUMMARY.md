---
phase: 02-office-completeness-route-checker-and-external-api
plan: 13
subsystem: api
tags: [openapi, zod-to-openapi, scalar, webhooks, contract-test, docs]
requires:
  - phase: 02-08
    provides: zod-only spec modules for orders and CMRs, the read endpoints
  - phase: 02-11
    provides: write-side spec modules, webhook subscription schemas, the 501 stubs
provides:
  - buildDocument() returning the OpenAPI 3.1 object (14 paths, 8 webhook events)
  - GET /api/v1/openapi.json (force-static, public)
  - /api-docs bundled Scalar page
  - contract test that ties the document to the route files on disk
affects: [02-16]
tech-stack:
  added: []
  patterns: ["document built only from zod-only modules, enforced by an import-graph test", "filesystem scan of route.ts exports compared with registered paths"]
key-files:
  created:
    - lib/api/v1/spec/openapi-init.ts
    - lib/api/v1/spec/registry.ts
    - lib/api/v1/spec/paths.ts
    - lib/api/v1/spec/webhook-events.ts
    - lib/api/v1/spec/build.ts
    - app/api/v1/openapi.json/route.ts
    - app/api-docs/page.tsx
    - app/api-docs/ApiDocs.tsx
    - tests/unit/api/openapi.test.ts
    - tests/unit/api/openapi-order.test.ts
    - tests/e2e/api-docs.spec.ts
  modified:
    - lib/api/v1/spec/common.ts
    - lib/api/v1/spec/orders-write.ts
key-decisions:
  - "registry.ts registers a clone of every named schema, so the document builds whatever order the server loaded the spec modules in"
  - "x-status planned / reserved is set as an operation extension; every operation carries bearerAuth explicitly and the document also sets it globally"
requirements-completed: [FR-API-04, FR-API-02, FR-API-03]
duration: 90min
completed: 2026-11-10
---

# Phase 2 Plan 13: OpenAPI 3.1 document and bundled docs page Summary

An OpenAPI 3.1 document built from the existing zod schemas now covers all 14 paths and the 8 webhook events, is served at `/api/v1/openapi.json`, and is readable and try-able at `/api-docs` through a bundled Scalar page; a filesystem contract test keeps it in step with the routes.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Registry, paths, webhook events, builder and the contract test | 74d8302 |
| 2 | JSON route, Scalar docs page, e2e smoke test (plus the load-order fix) | ff7c04b |

## What was done

- **Document.** `buildDocument()` (idempotent registrations, `OpenApiGeneratorV31`, `openapi: '3.1.0'`, `servers: [{url: '/api/v1'}]`) with a `bearerAuth` http bearer scheme on every operation, a shared `Error` schema for every 4xx/5xx response, and named component schemas (Order, CmrFull, CmrFields, RouteCheckResult and others). `info.description` states the legal position with the lib/legal wording only (verified digital copy, digital CMR (eCMR-ready), "Advisory, not legal advice").
- **Paths.** One registration per method and path of the existing routes. `POST /cmrs` and `GET /cmrs/{id}/pdf` carry `x-status: planned` and a 501 `Error` response. `GET /cmrs` documents the filter as `dsvOrderId`. The file download documents `application/octet-stream` binary.
- **Webhooks.** `cmr.captured`, `cmr.extracted`, `cmr.needs_review`, `cmr.flagged`, `cmr.approved`, `cmr.rejected` with the envelope `{id, type, occurredAt, data}`, the 13 base keys and the event extras; `cmr.issued` and `cmr.delivered` are `x-status: reserved`. The description in each event spells out `X-CMR-Signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + body)>`, the three other headers, the 60/120/240/480/960/1920 s retry schedule (7 attempts), at-least-once and unordered delivery, dedupe on `id` and ordering by `data.headSeq`. The test compares the prose with `RETRY_SCHEDULE_S` and `MAX_ATTEMPTS`.
- **Serving.** `GET /api/v1/openapi.json` is `force-static` with `Cache-Control: public, max-age=300`, no auth, and imports only `lib/api/v1/spec/build`. `/api-docs` is a server page that renders a client component loading Scalar with `ssr: false`, `withDefaultFonts: false`, `telemetry: false`, `hideClientButton: true`, `persistAuth: false`, no `proxyUrl`. No CSP was added (Phase 4); the required directives are recorded as a comment in the e2e spec.

## Contract test (tests/unit/api/openapi.test.ts, 13 tests)

- Routes on disk (exported GET/POST/... of every `app/api/v1/**/route.ts` except `openapi.json`, `[id]` mapped to `{id}`) equal the registered method and path set in both directions. Verified once by renaming the `/route-check` registration: the test failed with "routes without an OpenAPI registration: POST /route-check", then restored.
- Import graph of `build.ts` followed recursively over `@/` runtime imports (type-only imports and `{ type X }` specifiers ignored, with a unit test of the resolver): never `lib/env`, `lib/db`, `generated/prisma`, `@prisma/` or `next/`.
- Every `app/api/**/route.ts` (including the internal ones) exports only HTTP methods and segment config.
- No dangling `$ref`, planned and reserved markers, 3.1 structure, bearer on every operation, 401 and 429 documented everywhere, legal wording present.
- `openapi-order.test.ts` guards the load-order issue below.

## Verification

- `pnpm vitest run --project unit tests/unit/api` : 6 files, 30 tests pass; `tests/unit/legal-labels.test.ts` passes (forbidden-phrase scan).
- `pnpm lint` and `pnpm typecheck` clean (last run on the final tree).
- `pnpm build` succeeds and lists `/api-docs` and `/api/v1/openapi.json` (static).
- `pnpm exec playwright test tests/e2e/api-docs.spec.ts --project="Pixel 7"`: 2 passed (document served without a key with 3.1.x; docs page shows "CMR Flow API" and makes no request to a foreign origin).
- `grep -rn "z.preprocess" lib/api/v1/spec` finds nothing (two older comments that spelled the name out were reworded).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] OpenAPI document failed to build in the production build**
- **Found during:** Task 2 (first `pnpm build`: "t.openapi is not a function" while prerendering `/api/v1/openapi.json`)
- **Issue:** zod 4 schemas only get `.openapi()` when created after `extendZodWithOpenApi`. The build worker (and a running server) loads other routes' spec modules first, so `registry.register()` hit a schema without the method. Unit tests passed because the test imported the builder first.
- **Fix:** `registry.ts` registers `schema.clone()` (a fresh instance that has the method) through a small `reg()` helper, and `openapi-init.ts` still extends zod first. Added `openapi-order.test.ts`, which imports the spec modules before the builder.
- **Files modified:** lib/api/v1/spec/registry.ts, tests/unit/api/openapi-order.test.ts
- **Commit:** ff7c04b

### Other notes

- `lib/api/v1/spec/openapi-init.ts` is an extra file (the zod extension in its own first-imported module).
- The plan's behavior bullet gave event extras per event; they follow the data the code actually emits (`pageCount`, `parseStatus` and `flags`, `flags`, `newFlags`, `decidedBy` and `decidedAt`, `reason`).
- The first e2e attempt timed out in the Playwright `webServer` step (240 s) because the cold type check inside `pnpm build` alone took 2.8 minutes on this machine; with a warm cache the same command passed. Not a code issue.

## Known Stubs

None. The two planned endpoints answer 501 on purpose and are documented as planned.

## Threat Flags

None beyond the plan's threat model: T-02-64 to T-02-68 are mitigated (zod and static text only with the import-graph test, bundled Scalar with fonts/telemetry/proxy off and an origin-only e2e check, drift caught by the contract test, `persistAuth: false`, legal wording from lib/legal with the forbidden-phrase test passing). The ORS key was not printed or stored anywhere.

## Notes for later plans

- Plan 16 can link `/api-docs` and `/api/v1/openapi.json` from the API docs and mention that a CSP for `/api-docs` needs `script-src 'self' 'unsafe-inline'`, `style-src 'self' 'unsafe-inline'`, `connect-src 'self'`, `img-src 'self' data: blob:`, `font-src 'self'` (Phase 4; not verified with a CSP header on).
- Adding a route under `app/api/v1` now requires registering it in `lib/api/v1/spec/paths.ts`, otherwise the unit test fails.

## Self-Check: PASSED

Files found: all 11 created and 2 modified files listed above. Commits found: 74d8302, ff7c04b.
