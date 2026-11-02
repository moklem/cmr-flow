---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
plan: 04
subsystem: api
tags: [prisma-7, pg-boss, postgres-row-lock, hash-chain, outbox, tamper-evidence, next-intl, playwright]

requires:
  - phase: 01-03
    provides: createCmr, appendEventsTx, resolveActorRef, verifyRecord, verify page
  - phase: 01-02
    provides: hash chain, immutability triggers
provides:
  - mutate() general write path (row lock, version, events, projection, webhook outbox, jobs, eventKey idempotency)
  - Kernel types (MutationPlan, MutateCtx, MutateResult, ProjectionPatch)
  - Single-writer guard test
  - Verify page History section and data-version fingerprint
  - pnpm tamper:demo and tamper e2e (SPEC scenario 6)
affects: [01-05, 01-06, 01-07, 01-08, 01-09, 01-10, 01-11, 01-12]

tech-stack:
  added: []
  patterns:
    - "All post-creation writes go through mutate(cmrId, actor, fn, { eventKey })"
    - "fn is decision code only: no network I/O inside the transaction"
    - "Names are resolved from ActorProfile at read time; the chain holds only {ref, kind}"

key-files:
  created:
    - lib/cmr/kernel-types.ts
    - lib/cmr/history.ts
    - "app/(field)/v/[token]/History.tsx"
    - scripts/tamper-demo.ts
    - tests/integration/helpers.ts
    - tests/integration/mutate-concurrency.test.ts
    - tests/integration/mutate-roundtrip.test.ts
    - tests/integration/mutate-outbox.test.ts
    - tests/integration/tamper-demo.test.ts
    - tests/unit/kernel-guard.test.ts
    - tests/e2e/tamper.spec.ts
  modified:
    - lib/cmr/service.ts
    - "app/(field)/v/[token]/page.tsx"
    - messages/en/verify.json
    - messages/de/verify.json
    - docs/PROGRESS.md

key-decisions:
  - "mutate() takes the row lock before the eventKey check, so concurrent retries with one key apply exactly once"
  - "appendEventsTx got an optional recordPatch so version number, projection columns and chain head move in one UPDATE"
  - "mutate() accepts opts.db (like createCmr) so the 20-way test can use a 30-connection pool"
  - "Tamper script runs DISABLE TRIGGER USER / UPDATE inside one transaction and also ENABLE TRIGGER USER in finally, so even a killed process cannot leave triggers off"
  - "lib/storage/postgres.ts is allow-listed in the guard because it owns the Blob insert; a second guard test restricts storage.put to the kernel"

patterns-established:
  - "Guard test strips comments and matches across line breaks so it cannot be dodged by formatting"
  - "Integration helpers (tests/integration/helpers.ts) for fake pages and capture input"

requirements-completed: [FND-02, FR-T-02, FR-T-03, FR-T-04, FR-T-06]

duration: 70min
completed: 2026-11-02
---

# Phase 1 Plan 04: mutate() kernel, verify history and tamper demo Summary

**One concurrency-safe write path (`mutate()` with `SELECT ... FOR UPDATE`) writes versions, hash-chained events, projection, webhook outbox rows and jobs atomically, and the tamper demo turns `/v/{token}` red while the triggers are re-enabled in all cases.**

## Accomplishments

- `mutate()` locks the CmrRecord row, runs the pure decision function, writes `CmrVersion` (canonical JSON plus sha256), chained `AuditEvent`s (the first one carries `{version: {versionNo, dataHash}}` and the optional `eventKey`), the projection patch and head in a single UPDATE, one `WebhookDelivery` per active matching subscription with the exact JSON body, and pg-boss jobs via `fromPrisma(tx)`. A `null` plan is a no-op; a repeated `eventKey` returns `replayed: true` without writing.
- 20 parallel `mutate()` calls on one record yield seq 1..21 and 20 parallel version writes yield versions 1..20 with each mutation seeing the previous one (`base` 0..19); chains verify. Six parallel calls with one `eventKey` apply exactly once.
- Round trip: unicode (Müller, Łódź, Zażółć), floats (12500.5, 0.85, 1e-7, 0.1+0.2), nulls and nested arrays verify through a second Prisma client.
- Rollback proven twice: a throwing `fn`, and a failing `boss.send` after version, events and outbox rows were written, both leave counts unchanged.
- Guard test (`tests/unit/kernel-guard.test.ts`) scans `app`, `lib`, `scripts`, `prisma`. Verified once with a temporary offending file (test failed and named the file), then removed.
- Verify page: History (event label, time, role, name or "Name removed") and data-version fingerprint, EN and DE.
- `pnpm tamper:demo -- <publicId|cmrId> [--seq N]`: transactional trigger bypass, always re-enables, refuses non-local DBs unless `ALLOW_DEMO_RESET=true`, TLS for hosted DBs, prints the verify URL.

## Task Commits

1. Task 1: `65fa4d7` (feat) - mutate(), kernel types, three integration tests, guard test
2. Task 2: `79568a4` (feat) - history, verify page, tamper script, tamper tests
3. Progress notes: `5ecc17a` (docs)

## Verification

- `pnpm lint`, `pnpm typecheck`: pass
- `pnpm test` (unit + integration): 15 files, 104 tests pass
- `pnpm test:e2e`: health, skeleton and tamper specs pass (Pixel 7 project, `next build && next start`)
- `grep "DISABLE TRIGGER ALL" scripts`: no match

## Deviations from Plan

**1. [Rule 3 - Blocking] Guard needed an allow-list entry for `lib/storage/postgres.ts`**
- The plan's exclusion list did not include the Storage implementation, which contains `blob.create`. Added it and a second guard test that restricts every `storage.put` call to the kernel, so the intent (only the kernel writes Blob) still holds.
- **Commit:** 65fa4d7

**2. Row lock before idempotency check (ordering change)**
- The plan lists the eventKey check first. It now runs after the lock so two concurrent retries cannot both pass it; covered by the parallel eventKey test.

**3. Tamper runs in a transaction**
- Plan: disable, update, `finally` enable. Implemented inside BEGIN/COMMIT with a `finally` that still issues `ENABLE TRIGGER USER`, so a killed process cannot leave triggers disabled (T-01-20). The tests assert `tgenabled = 'O'` after success, after a failing UPDATE and after zero matching rows.

**4. Name-removed coverage is at data level**
- "Name removed" is covered by an integration test on `loadHistory` (redacted profile gives `redacted: true`, no label) and rendered by `History.tsx` via `verify.nameRemoved`; there is no component or e2e test that renders the string for a redacted profile.

## Known Stubs

None.

## Honesty notes

- I did not run a mutation test that removes `FOR UPDATE` to show the 20-way test fails without the lock (the attempt to do it with a git checkout revert was blocked by the permission layer, and I did not retry). The concurrency tests prove the final state is correct; they are not proven to be sensitive to the lock itself.
- No webhook dispatcher exists (Phase 2); outbox rows are only written when an active subscription lists the event.

## Threat Flags

None beyond the plan's threat model. T-01-17 (row lock, retry, 20-way test), T-01-18 (guard test), T-01-19 (eventKey replay), T-01-20 (finally re-enable, local-only guard), T-01-21 (read-time names, no device id/ip in `loadHistory`) are mitigated as planned.

## Self-Check: PASSED

- Files exist: lib/cmr/kernel-types.ts, lib/cmr/history.ts, scripts/tamper-demo.ts, tests/unit/kernel-guard.test.ts, tests/e2e/tamper.spec.ts, app/(field)/v/[token]/History.tsx
- Commits 65fa4d7, 79568a4, 5ecc17a exist
