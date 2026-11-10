---
phase: 02-office-completeness-route-checker-and-external-api
plan: 08
subsystem: api
tags: [rest-api, api-keys, bearer-auth, rate-limit, serializers, cursor-pagination, seed]
requires:
  - phase: 02-01
    provides: ApiKey.prefix, CmrRecord (updatedAt, id) index, Order.podStatus
  - phase: 02-03
    provides: backfillPodStatus, podStatus on Order
provides:
  - auth 'api' mode in defineRoute (Bearer key, rate limits, uniform 401)
  - lib/api/v1 keys, cursor, auth, serialize, queries and zod-only spec modules
  - seven read endpoints under /api/v1 (order, cmr list, cmr, versions, events, verify, files)
  - seed using the shared key helpers, storing the key prefix and backfilling podStatus
affects: [02-09, 02-10, 02-13]
tech-stack:
  added: []
  patterns: ["allow-list serializers (no row spreads)", "keyset changes feed on (updatedAt, id)", "route wrappers return Response.json with Cache-Control no-store"]
key-files:
  created:
    - lib/api/v1/keys.ts
    - lib/api/v1/cursor.ts
    - lib/api/v1/auth.ts
    - lib/api/v1/serialize.ts
    - lib/api/v1/queries.ts
    - lib/api/v1/spec/common.ts
    - lib/api/v1/spec/orders.ts
    - lib/api/v1/spec/cmrs.ts
    - app/api/v1/orders/[dsvOrderId]/route.ts
    - app/api/v1/cmrs/route.ts
    - app/api/v1/cmrs/[id]/route.ts
    - app/api/v1/cmrs/[id]/versions/route.ts
    - app/api/v1/cmrs/[id]/events/route.ts
    - app/api/v1/cmrs/[id]/verify/route.ts
    - app/api/v1/cmrs/[id]/files/[fileId]/route.ts
    - tests/unit/api/cursor.test.ts
    - tests/unit/api/keys.test.ts
    - tests/integration/api-auth.test.ts
    - tests/integration/api-v1-read.test.ts
  modified:
    - lib/api/define-route.ts
    - prisma/seed.ts
    - tests/integration/seed.test.ts
key-decisions:
  - "Event payloads leave only for approved, rejected, reopened, matched, flag_added, route_checked, route_override; name-like keys are stripped at any depth, route_override exposes {transit} only and route_checked loses its override and input"
  - "GET /cmrs/{id} and the list use the internal cuid as id (the same id the webhook payload calls cmrId)"
  - "The failed-auth limiter counts a failure and answers 429 from the 31st failure of one trusted address; there is no bucket without x-forwarded-for"
requirements-completed: [FR-API-01, FR-API-02]
duration: 50min
completed: 2026-11-10
---

# Phase 2 Plan 08: Bearer API-key auth and the /api/v1 read endpoints Summary

Bearer API keys (cmr_ plus 32 random bytes, sha256 only) now open seven allow-listed read endpoints with a stable (updatedAt, id) changes feed, per-key and failed-auth rate limits and one uniform 401.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Key helpers, cursor, Bearer auth mode, limiters, auth integration test | 46523b8 |
| 2 | Allow-list serializers, queries and the seven read endpoints | 3545858 |
| 3 | Seed uses shared key helpers, stores the prefix, backfills podStatus | 5fee524 |

## What was done

- **Auth.** `defineRoute` accepts `auth: 'api'`: it reads only the Authorization header (scheme case-insensitive, token at most 200 characters), looks up the sha256, rejects missing, unknown and revoked keys with the same 401 `UNAUTHENTICATED` body and `WWW-Authenticate: Bearer`, never reads the office cookie and skips the Origin check. `user` is typed `SessionUser` only for the two office modes and `apiKey {id, name}` only for `'api'`; existing routes compile unchanged. Limiters: 120 per minute per key (429 `RATE_LIMITED` with `Retry-After`), 30 failed authentications per minute per trusted client address (none without a trusted address). `lastUsedAt` is written on first use and then at most once a minute per key.
- **Endpoints.** `GET /orders/{dsvOrderId}` (podStatus, linked `cmrIds`, 404 `ORDER_NOT_FOUND`), `GET /cmrs` (changes feed, keyset cursor, `limit` 1..100 default 50, filters status, flag, origin, dsvOrderId, since, 400 on a bad cursor), `GET /cmrs/{id}`, `/versions`, `/events`, `/verify` and `/files/{fileId}` (looked up by both ids, attachment, nosniff, `ETag: "<sha256>"`, stored mime). Every response carries `Cache-Control: no-store`.
- **Privacy.** `serialize.ts` writes every output key by name. The record `meta`, `extraction`, `statusToken`, `captureLinkToken`, driver name, device id and the ActorProfile labels never reach the serializers (narrow `select` clauses). The stored route check is parsed through the route schema and its override is reduced to `{transit, at}` (the clerk username and free-text reason stay internal). The integration test greps every response body for the driver name, device id, status token, capture link token, `actorName`, `"attestation"`, `"extraction"`, `"statusToken"`, `"captureLinkToken"`, `clerk-anna` and `Driver reports detour`, and passes.
- **Seed.** `prisma/seed.ts` imports `generateApiKey`, `hashApiKey` and `keyPrefix` from `lib/api/v1/keys` (and re-exports `hashApiKey`), stores the 8-character prefix of the demo key when the plaintext is known (also on an existing row), and calls `backfillPodStatus(db)` after the orders and keys. Generated demo keys are now 43 characters of entropy like every other key (they were 24 bytes).

## Verification

- `pnpm test:unit`: 55 files, 667 tests pass (cursor, keys, rate-limit and client-ip among them).
- `api-auth.test.ts` (6), `api-v1-read.test.ts` (20), `seed.test.ts` and `demo-reset.test.ts` (14) pass.
- Full `pnpm test:integration`: 30 files, 288 tests pass (no seed flake).
- `pnpm lint` and `pnpm typecheck` clean; `pnpm build` succeeds and lists the seven `/api/v1` routes.
- Acceptance greps: `lib/api/v1/spec/common.ts` has one import (zod); no `...row`, `...record` or `...order` in `serialize.ts`; no `createHash` in `prisma/seed.ts`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Seed test must approve through the review service**
- **Found during:** Task 3
- **Issue:** The planned "linked approved delivery proof" test first set `reviewStatus: 'APPROVED'` through a system `mutate`, which the kernel guard refuses (only an office user may approve, SPEC 24.4).
- **Fix:** The test links the record as NEEDS_REVIEW and approves it with `approveRecord`.
- **Files modified:** tests/integration/seed.test.ts
- **Commit:** 5fee524

### Minor deviations

- `lib/api/v1/spec/cmrs.ts` also imports `cmrFieldsSchema` from `@/lib/cmr/schema` (a zod-only module). The acceptance wording lists only zod and `@/lib/route/schema`, but the point (no database, no env at OpenAPI generation) holds, and the field schema is what the OpenAPI document needs to describe `fields` and version `data`.
- The response field `fields.meta` (form layout, language, document type of the CMR itself) is part of `cmrFieldsSchema`, so the key `meta` appears inside `fields`. The test asserts the record-level `meta` column is absent (top-level key) and greps for the record-level contents instead of the bare word.
- The verify response omits `problems` (free-text diagnostics); `failures` is returned instead.
- `GET /cmrs/{id}/versions` and `/events` return `{items: [...]}` (the plan did not fix the envelope).

## Known flake

`tests/integration/seed.test.ts` "is idempotent" (shares the test database with `demo-reset.test.ts`) did not fail in any run of this plan, including the combined seed plus demo-reset run, so no change was made to the isolation.

## Known Stubs

None.

## Threat Flags

None. New surface is the planned `/api/v1` read endpoints; mitigations T-02-34 to T-02-40 are implemented and tested. No API key or ORS key was printed or stored in a tracked file.

## Notes for later plans

- 02-09/02-10 can use `defineRoute({auth: 'api', ...})` and `apiKey.name` as the API actor label.
- `spec/*` modules are ready for `registry.registerPath` in plan 13; the list query schema is `cmrListQuerySchema`.
- Rate-limit state is per process (one Render instance), as for the existing limiters.

## Self-Check: PASSED

Files found: all 19 created files and 3 modified files listed above. Commits found: 46523b8, 3545858, 5fee524.
