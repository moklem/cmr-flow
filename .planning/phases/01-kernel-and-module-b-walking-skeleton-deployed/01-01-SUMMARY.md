---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
plan: 01
subsystem: infra
tags: [nextjs-16, turbopack, prisma-7, pg-boss-12, next-intl, vitest, playwright, pnpm-12, docker-postgres]

requires: []
provides:
  - Pinned Phase 1 dependency set and every CLAUDE.md pnpm script
  - Local Postgres 17 on host port 5433 with cmr, cmr_test, cmr_e2e
  - Lazy typed env (zod 4), pino logger, Prisma 7 adapter client
  - pg-boss 12 singleton started from instrumentation.ts, five queues created per boot
  - Cookie-locale next-intl (no URL prefix, EN fallback), Tailwind 4 design tokens, manifest
  - GET /api/health, vitest unit + integration projects, Playwright config, CI workflow
affects: [01-02, 01-03, 01-04, 01-05, 01-06, 01-07, 01-08, 01-09, 01-10, 01-11, 01-12]

tech-stack:
  added: [next 16.4.4, react 19.3.1, prisma 7.10.1, pg-boss 12.38.0, zod 4.6.7, next-intl 4.14.9, tailwindcss 4.3.3, vitest 5.0.5, playwright 1.64.1, lucide-react 1.66.0, pino 10.4.0]
  patterns:
    - "globalThis singletons (__prisma, __bossPromise, __workersStarted) shared across Next module graphs"
    - "Lazy Proxy for env and prisma so next build needs no runtime env"
    - "messages/{locale}/{namespace}.json files merged over EN so parallel plans never edit one file"
    - "Integration tests reset cmr_test (refuses names not ending in _test) and run prisma migrate deploy through node"

key-files:
  created:
    - package.json
    - pnpm-workspace.yaml
    - next.config.ts
    - instrumentation.ts
    - lib/env.ts
    - lib/db.ts
    - lib/log.ts
    - lib/jobs/boss.ts
    - lib/jobs/queues.ts
    - lib/jobs/start.ts
    - i18n/request.ts
    - i18n/locales.ts
    - app/api/health/route.ts
    - tests/integration/boss-from-prisma.test.ts
    - tests/e2e/health.spec.ts
    - docker-compose.yml
    - .github/workflows/ci.yml
    - docs/PROGRESS.md
  modified: []

key-decisions:
  - "Spike S1 passed: fromPrisma(tx) enqueues atomically on Prisma 7.10.1 (commit-visible, rollback-invisible); no post-commit fallback needed"
  - "Spike S2 passed: install, lint, typecheck, test, build and next start all work in the current long repo path; repo not moved"
  - "package.json is type: module; pino-pretty moved to dependencies because lib/log.ts imports it statically"
  - "@parcel/watcher and @swc/core (transitive via next-intl) build scripts set false in allowBuilds; prebuilt binaries suffice"
  - "env and prisma are lazy Proxies so importing them during next build does not require DATABASE_URL or SESSION_SECRET"

patterns-established:
  - "No proxy.ts or middleware.ts; auth is checked in handlers"
  - "Pure layer (lib/audit, lib/validation, lib/cmr/schema|fields|wire) is guarded from importing lib/db and generated Prisma by ESLint no-restricted-imports"

requirements-completed: [FND-01, FND-04]

duration: 45min
completed: 2026-11-02
---

# Phase 1 Plan 01: Scaffold and Runtime Spike Summary

**Next 16 (Turbopack) + Prisma 7.10.1 adapter + pg-boss 12 started from instrumentation.ts, with transactional `fromPrisma(tx)` enqueue proven on a long Windows repo path, and a health endpoint reporting db/worker status.**

## Performance

- **Tasks:** 3 (Task 1 was a human-action checkpoint resolved by the orchestrator before this run; Tasks 2 and 3 executed)
- **Files created:** about 40

## Accomplishments

- Repo scaffold with exact pins, pnpm 12 `allowBuilds` allow-list (no `dangerouslyAllowAllBuilds`), all CLAUDE.md scripts (some target scripts created by later plans).
- Postgres 17 via docker compose on 5433 with `cmr`, `cmr_test`, `cmr_e2e` verified with `\l`.
- Worker bootstrap: `instrumentation.ts` (nodejs runtime only, skips `phase-production-build`, errors caught) -> `startWorkers()` -> `getBoss()` globalThis singleton with mandatory `error` listener; queues `extract` (expireInSeconds 90, retryLimit 1), `route`, `webhook` (30 s), `email`, `sweep` created on every boot. `workers started` logged exactly once across repeated health calls.
- Cookie-based next-intl: `NEXT_LOCALE` cookie sets `<html lang>` (verified pl and de via curl), Accept-Language fallback, EN merged under other locales.
- 10 tests green (env, locales, boss-from-prisma), `pnpm build` green, health e2e green against `next build && next start`.

## Spike results

- **S1 (fromPrisma in a Prisma 7 transaction): PASSED.** `boss.send(queue, data, { db: fromPrisma(tx) })` inside `prisma.$transaction` creates a job visible after commit; after a thrown rollback `getJobById` returns null. Prisma `$queryRawUnsafe` on the interactive tx client is all the adapter needs.
- **S2 (long path): PASSED.** Path contains spaces and a comma and is roughly 100 characters long; with `LongPathsEnabled=1` and `core.longpaths=true`, `pnpm install`, `build`, `lint`, `typecheck`, `test` and `next start` succeed in place.

## Package approval (Task 1)

User delegated the package-legitimacy check to the orchestrator. Verified against the live npm registry on 2026-11-02: exact versions exist, repositories match upstream, no deprecations, no postinstall scripts of concern; the only install hook is prisma@7.10.1 `preinstall` (official, covered by `allowBuilds`). lucide-react pinned exactly to 1.66.0 (lucide-icons/lucide, no install scripts). Approved.

## Task Commits

1. **Task 1: Windows machine prep and package approval** - resolved by orchestrator, no commit
2. **Task 2: Scaffold tooling, configs, scripts, local Postgres** - `d5f65a7` (chore)
3. **Task 3: Runtime spike (env, db, pg-boss, i18n, health)** - `5f594ef` (feat)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] pnpm refused to install transitive build scripts**
- **Found during:** Task 2 (`pnpm install`, ERR_PNPM_IGNORED_BUILDS)
- **Issue:** `@parcel/watcher` and `@swc/core` (dependencies of next-intl) have install scripts not in the allow-list.
- **Fix:** Set both to `false` in `pnpm-workspace.yaml` (prebuilt platform binaries are used; build and runtime verified).
- **Commit:** d5f65a7

**2. [Rule 3 - Blocking] ESLint warning about missing pages directory**
- **Fix:** Disabled `@next/next/no-html-link-for-pages` (App Router only).
- **Commit:** d5f65a7

**3. [Rule 1 - Bug] Vitest config loaded as CJS (ESM syntax warning, `__dirname`)**
- **Fix:** `"type": "module"` in package.json, `fileURLToPath(import.meta.url)` in vitest.config.ts; integration setup runs the prisma CLI via `process.execPath` instead of `pnpm` with `shell: true` (removes DEP0190 warning).
- **Commit:** 5f594ef

**4. [Rule 3 - Blocking] pino-pretty is imported statically**
- **Fix:** Moved from devDependencies to dependencies (Render production installs would otherwise fail at runtime).
- **Commit:** 5f594ef

**5. [Rule 2 - Robustness] Lazy env and prisma**
- `env` and `prisma` are lazy Proxies so `next build` does not need runtime secrets. SESSION_SECRET production check is skipped during `phase-production-build`.
- **Commit:** 5f594ef

Pnpm also auto-added a `minimumReleaseAgeExclude` block to `pnpm-workspace.yaml` (Next and jose versions newer than the release-age window); left in place.

**Total deviations:** 5 auto-fixed, no architectural changes.

## Known Stubs

None. `handlers` in `lib/jobs/start.ts` is intentionally empty; plan 01-07 registers extract and sweep. Scripts named in package.json (seed, demo-reset, eval-extraction, make-fixture-cmrs, tamper-demo, check-model) do not exist yet and are created by later plans, as the plan states.

## Threat Flags

None. `/api/health` returns booleans and mode only; no proxy.ts/middleware.ts exists.

## Verification

`pnpm lint`, `pnpm typecheck`, `pnpm test` (3 files, 10 tests), `pnpm build`, and `pnpm test:e2e tests/e2e/health.spec.ts` all pass on Windows in the long repo path. Migration directory is empty until plan 01-02 (`prisma migrate deploy` reports no migrations).

## Self-Check: PASSED

- Key files present (package.json, instrumentation.ts, lib/jobs/boss.ts, lib/jobs/queues.ts, i18n/request.ts, app/api/health/route.ts, .gitattributes); no proxy.ts or middleware.ts.
- Commits d5f65a7 and 5f594ef exist.
