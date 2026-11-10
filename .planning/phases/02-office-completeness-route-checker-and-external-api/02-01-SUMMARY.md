---
phase: 02-office-completeness-route-checker-and-external-api
plan: 01
subsystem: infra
tags: [prisma, migration, env, pnpm, turf, zod-to-openapi, scalar]
requires:
  - phase: 01
    provides: Prisma schema, seed, demo reset, env schema
provides:
  - five Phase 2 packages installed at exact versions
  - ORS_API_KEY, EU_TRANSIT_OK, RULES_STALE_DAYS env settings
  - one additive Phase 2 migration with regenerated Prisma client
  - demo reset aware of WebhookAttempt and Order.podStatus
  - SPEC 24.11 Phase 2 decisions
affects: [02-02, 02-03, 02-04, 02-05, 02-06, 02-07, 02-08, 02-09, 02-10, 02-11, 02-12, 02-13, 02-14, 02-15, 02-16, 02-17]
tech-stack:
  added: ["@turf/boolean-point-in-polygon 7.4.0", "@turf/helpers 7.4.0", "@turf/simplify 7.4.0", "@asteasolutions/zod-to-openapi 9.1.0", "@scalar/api-reference-react 0.9.88"]
  patterns: ["one blocking migration for the whole phase so later plans stay file-disjoint"]
key-files:
  created:
    - prisma/migrations/20261110120000_phase2_route_api/migration.sql
  modified:
    - package.json
    - pnpm-lock.yaml
    - pnpm-workspace.yaml
    - lib/env.ts
    - tests/unit/env.test.ts
    - .env.example
    - render.yaml
    - docs/SPEC.md
    - prisma/schema.prisma
    - scripts/demo-reset.ts
    - tests/integration/demo-reset.test.ts
key-decisions:
  - "Packages installed with exact pins after the read-only registry check (repository, no install scripts) and the user's approval of 2026-11-10"
  - "vue-demi build script refused explicitly via allowBuilds: false so pnpm install --frozen-lockfile (Render build) does not fail with ERR_PNPM_IGNORED_BUILDS"
patterns-established:
  - "WebhookAttempt is a mutable operational log outside the immutability triggers; GeoCache and RouteCache survive a demo reset"
requirements-completed: [FR-R-01, FR-R-02, FR-API-01, FR-API-03, FR-API-04, FR-O-05]
duration: 25min
completed: 2026-11-10
---

# Phase 2 Plan 01: Packages, env settings and Phase 2 schema migration Summary

Five exact-pinned packages, three optional env settings and one additive Prisma migration (WebhookAttempt, GeoCache, RouteCache plus new columns and indexes) with a regenerated client and a demo reset that knows the new tables.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Confirm packages are legitimate (auto, pre-approved) | no commit (read-only `npm view` check) |
| 2 | Install packages, env settings, deploy config, SPEC 24.11 | de16277 |
| 3 | Schema migration, client regeneration, demo-reset update | ecf417d |

## What was done

- Task 1: `npm view <pkg>@<version>` for all five packages returned the expected version and the Turf, zod-to-openapi and scalar GitHub repositories, with no preinstall, install or postinstall script.
- Task 2: `pnpm add` with exact versions. `lib/env.ts` gained `ORS_API_KEY` (optional), `EU_TRANSIT_OK` (default true) and `RULES_STALE_DAYS` (optional positive integer) with unit tests. `.env.example` has a "Route checker" block including `SEED_API_KEY`. `render.yaml` has `ORS_API_KEY` and `SEED_API_KEY` (`sync: false`) and `EU_TRANSIT_OK`. SPEC section 24.11 records the Phase 2 decisions (D-02, D-04 to D-06, D-11, D-13, D-15, D-19 to D-23).
- Task 3: schema edits exactly as planned. The migration was generated with `--create-only`, hand-read (additive only, no DROP, immutable tables untouched, LF endings), renamed to `20261110120000_phase2_route_api`, applied with `pnpm db:migrate` and the client regenerated. `RESET_TABLES` lists `WebhookAttempt` before `WebhookDelivery`; `truncateCaptured` runs `UPDATE "Order" SET "podStatus" = 'NONE'` in the same transaction. The integration test inserts a WebhookAttempt and an APPROVED order before the reset and checks that the caches survive.

## Verification

- `pnpm vitest run --project unit tests/unit/env.test.ts`: 13 passed.
- `pnpm vitest run --project integration` for demo-reset, immutability-triggers and seed: 24 passed (the global setup ran `migrate deploy` of all four migrations on the test database, so the new migration applies on a fresh database).
- `pnpm prisma validate`, `pnpm prisma migrate status` (up to date), `pnpm typecheck`, `pnpm lint` (no findings) and `pnpm test:unit` (39 files, 462 tests) all pass.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] pnpm install fails on the vue-demi build script**
- **Found during:** Task 2
- **Issue:** `@scalar/api-reference-react` pulls in `vue-demi@0.14.10`, which has a postinstall. pnpm 12 exits with `ERR_PNPM_IGNORED_BUILDS` on `pnpm add` and on every later `pnpm install --frozen-lockfile`, which would break the Render build command.
- **Fix:** Added `vue-demi: false` to `allowBuilds` in `pnpm-workspace.yaml`. This refuses the script explicitly (the same pattern as the existing `@parcel/watcher: false`); it does not approve any build. The plan said to leave `allowBuilds` untouched, but the intent (no new build scripts allowed) is kept and `pnpm install --frozen-lockfile` now succeeds. The five direct packages have no install script.
- **Files modified:** `pnpm-workspace.yaml`
- **Commit:** de16277

**2. Migration folder name** kept as the plan path `20261110120000_phase2_route_api` (the generated timestamp `20261110031010` also sorted after the previous migration; renamed only to match the plan's artifact path before applying).

None of the other work deviated from the plan.

## Known Stubs

None.

## Threat Flags

None. `ORS_API_KEY` was never printed, logged or written to a tracked file.

## Notes for later plans

- `pnpm db:up` was needed (the local Postgres container had stopped); it now runs.
- The `generated/prisma` client exposes `webhookAttempt`, `geoCache` and `routeCache` delegates (the demo-reset test uses all three).

## Self-Check: PASSED

Files found: migration.sql, lib/env.ts, docs/SPEC.md (24.11), scripts/demo-reset.ts. Commits found: de16277, ecf417d.
