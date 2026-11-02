---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
plan: 02
subsystem: database
tags: [prisma-7, postgres-triggers, hash-chain, rfc8785, canonicalize, vitest, playwright]

requires:
  - phase: 01-01
    provides: Prisma 7 client/adapter, vitest projects, integration global setup, Playwright config
provides:
  - Complete Phase 1 Prisma schema (init migration) plus immutability trigger migration
  - Pure hash-chain library (toPlainJson, canonicalJson, sha256Hex, dataHash, GENESIS, hashEvent, verifyChain)
  - Failing walking-skeleton e2e spec, e2e global setup and a synthetic fixture JPEG
affects: [01-03, 01-04, 01-05, 01-06, 01-07, 01-08, 01-09, 01-10, 01-11, 01-12]

tech-stack:
  added: []
  patterns:
    - "Immutable history tables enforced by BEFORE UPDATE/DELETE row and BEFORE TRUNCATE statement triggers"
    - "Audit event stores canonical string plus hash; verifyChain re-derives both from jsonb-read fields"
    - "App-generated millisecond ISO 'at' string; hashEvent rejects anything else"

key-files:
  created:
    - prisma/migrations/20261102183942_init/migration.sql
    - prisma/migrations/20261102183948_immutability/migration.sql
    - lib/audit/types.ts
    - lib/audit/canonical.ts
    - lib/audit/hash.ts
    - lib/audit/chain.ts
    - tests/unit/audit/canonical.test.ts
    - tests/unit/audit/chain.test.ts
    - tests/integration/immutability-triggers.test.ts
    - tests/e2e/skeleton.spec.ts
    - tests/e2e/global-setup.ts
    - scripts/make-skeleton-fixture.ts
    - fixtures/cmr-images/skeleton-sample.jpg
  modified:
    - prisma/schema.prisma
    - playwright.config.ts
    - .gitignore
    - docs/PROGRESS.md

key-decisions:
  - "Added a PodStatus enum and Order.podStatus (FR-X-02) to the schema so no later plan needs a migration"
  - "e2e global setup resets only the public schema: Playwright starts webServer before globalSetup, so the app already owns pgboss"
  - "Relations from immutable tables carry no onDelete cascade (FileRef.blob, CmrVersion/AuditEvent/FileRef -> CmrRecord)"

patterns-established:
  - "Pure audit layer imports only node:crypto and canonicalize"
  - "Specs read tests/e2e/.state.json (gitignored) inside the test body, not at module load"

requirements-completed: [FR-T-01, FR-T-03, FR-T-05]

duration: 50min
completed: 2026-11-02
---

# Phase 1 Plan 02: Schema, Immutability Triggers and Pure Hash Chain Summary

**Full Phase 1 Postgres model with trigger-enforced append-only history tables, an RFC 8785 hash-chain library with tamper-detecting verifyChain, and a deliberately failing skeleton e2e spec.**

## Accomplishments

- Complete Prisma schema (records, versions, files, blobs, audit events, actor profiles, share/capture links, API keys, office users, webhooks) applied as migration `init`; `reject_mutation` triggers on AuditEvent, CmrVersion, FileRef and Blob in a hand-written second migration (LF endings). `prisma migrate status` is up to date on `cmr`; `cmr_test` migrates via the integration global setup.
- Integration test proves all 12 rejections (4 tables x UPDATE/DELETE/TRUNCATE), that inserts still work and that rows are unchanged afterwards.
- `lib/audit/*` pure functions: 25 unit tests cover key-order independence, unicode, number formatting, every hash field, ms-only `at`, and tamper cases (payload, prevHash, first prevHash, seq gap, edited canonical, edited jsonb, replaced hash, version data/dataHash, file bytes).
- Skeleton e2e spec, e2e global setup (reset, `migrate deploy`, optional seed, `CaptureLink` insert, `.state.json`) and a sharp-generated synthetic JPEG (starts with FF D8 FF).

## Task Commits

1. Task 1: Schema + immutability triggers + test - `f611a43` (feat)
2. Task 2: Failing skeleton e2e, global setup, fixture - `f71774b` (test)
3. Task 3 RED: failing audit tests - `192b51c` (test)
4. Task 3 GREEN: canonical/hash/chain implementation - `43b91fe` (feat)
5. Progress notes - `12aedb7` (docs)


## Skeleton e2e RED state (as required)

`pnpm test:e2e tests/e2e/skeleton.spec.ts` exits non-zero. Global setup succeeds (schema reset, both migrations applied, CaptureLink inserted). The test navigates to `/s/{token}`, the page renders the Next.js 404 (`heading "404"` in the error context), and it fails at `locator('input[type=file]')` with a timeout because the page does not exist yet. This is the intended reason; plan 01-03 makes it pass.

## Deviations from Plan

**1. [Rule 2 - Missing critical] Extra `PodStatus` enum and `Order.podStatus`**
- FR-X-02 requires orders to carry a POD status; adding it now avoids a schema change in a later plan. Defaults to `NONE`.
- Commit: f611a43

**2. [Rule 1 - Bug] e2e global setup cannot drop `pgboss`**
- The plan said to drop/recreate `public` and `pgboss`. Playwright launches the webServer before globalSetup, so the live pg-boss would lose its schema. Only `public` is reset. The setup also refuses database names not ending in `_e2e`.
- Commit: f71774b

**3. [Rule 3 - Blocking] Chromium for Playwright was not installed**
- `pnpm exec playwright install chromium` (the official browser download required by CLAUDE.md, not an npm package) was run once so the spec could reach the page.

**4. [Rule 1 - Bug] strict index typing in tests and `verifyChain`**
- `noUncheckedIndexedAccess` flagged array indexing; `headHash` uses `events.at(-1)?.hash ?? null` and tests use a small `at()` helper.
- Commit: 43b91fe

Other: `prisma format` reordered/aligned the schema file; relations on the immutable tables were added (without cascade) to keep FKs in the database. `Blob.file` is the back-relation for `FileRef.blob`.

## Known Stubs

None.

## Threat Flags

None. T-01-05 to T-01-08 are mitigated as planned (triggers, canonical hash incl. prevHash/seq, app-generated ms `at`, `{ref, kind}` actor only). T-01-09 (DB owner can disable triggers) remains accepted and documented.

## Verification

- `pnpm lint`, `pnpm typecheck`: pass
- `pnpm vitest run` (unit + integration): 6 files, 57 tests pass
- `pnpm prisma migrate status`: up to date
- Skeleton e2e: RED for the expected missing-page reason

## Self-Check: PASSED

- Files exist: lib/audit/{types,canonical,hash,chain}.ts, both migrations, tests/unit/audit/*, tests/integration/immutability-triggers.test.ts, tests/e2e/{skeleton.spec.ts,global-setup.ts}, fixtures/cmr-images/skeleton-sample.jpg
- Commits f611a43, f71774b, 43b91fe exist
