---
phase: 02-office-completeness-route-checker-and-external-api
plan: 03
subsystem: kernel
tags: [pod-status, webhooks, outbox, mutation-kernel, prisma]
requires:
  - phase: 02-01
    provides: Order.podStatus column and the Phase 2 migration
provides:
  - pure derivePodStatus, podComplete, isDeliveryProof (FR-X-02)
  - webhook event catalogue (6 firing, 2 reserved) and a 13-key buildEventBase allow-list
  - Order.podStatus recomputed inside mutate() with Order rows locked in id order
  - enriched webhook outbox payloads (computed keys win, caller extras survive)
  - MutateResult.deliveryIds and a best-effort post-commit enqueue (notifyDeliveries)
  - ProjectionPatch routeCheck and routeVerdict
affects: [02-05, 02-08, 02-09, 02-11]
tech-stack:
  added: []
  patterns: ["Order rows are locked before the CmrRecord update (FK key-share lock) to avoid lock-upgrade deadlocks", "post-commit side effects are fire-and-forget and the outbox row stays the source of truth"]
key-files:
  created:
    - lib/cmr/pod.ts
    - lib/cmr/pod-recompute.ts
    - lib/webhooks/events.ts
    - lib/webhooks/enqueue.ts
    - tests/unit/cmr/pod.test.ts
    - tests/unit/webhooks/events.test.ts
    - tests/integration/pod-status.test.ts
  modified:
    - lib/cmr/kernel-types.ts
    - lib/cmr/service.ts
    - tests/integration/mutate-outbox.test.ts
key-decisions:
  - "lockOrdersTx runs before appendEventsTx (not after, as the plan text says); recomputePodStatusTx runs after it. The CmrRecord update takes FOR KEY SHARE on the referenced Order row, so locking FOR UPDATE afterwards from two transactions could deadlock."
  - "The payload base is only built when the plan has webhooks, and the order is loaded only then"
requirements-completed: [FR-X-02, FR-API-03]
duration: 35min
completed: 2026-11-10
---

# Phase 2 Plan 03: podStatus, enriched webhook payload and kernel projection fields Summary

Order.podStatus (NONE, CAPTURED, APPROVED) is now derived from the linked delivery proofs inside the same transaction as the audit event, and every webhook outbox row carries a 13-key allow-listed base (podStatus, dsvOrderId, podComplete and more) merged under the caller's extras.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Pure podStatus and event-base functions, event catalogue, enqueue helper | 6ad9751 |
| 2 | Kernel enrichment, Order row lock, podStatus recompute, route projection fields | 2b4b4fe |

## What was done

- `derivePodStatus`: only a delivery proof counts (captureMoment DELIVERY_POD or stage DELIVERED). REJECTED gives NONE, APPROVED without a block-severity flag gives APPROVED, everything else CAPTURED; the best record wins. PICKUP records never change the result.
- `buildEventBase` returns exactly 13 keys (unit test asserts the key set, also against a record carrying extra fields) so no meta, names, contacts, extraction or tokens can leave the system (T-02-08).
- `mutate()`: when the projection sets orderId, reviewStatus, flagCodes or stage, the old and new order are locked FOR UPDATE in id order, the event and projection are appended, then podStatus is recomputed. The webhook data is `{...callerData, ...eventBase}` built from the post-state record and the recomputed order. `deliveryIds` is reset per transaction attempt, empty for replays and no-ops. After commit `opts.notify ?? notifyDeliveries` is called without awaiting and its failure is swallowed; with no deliveries pg-boss is never touched (WR-06).
- `enqueueDeliveries` sends `{deliveryId, attempt: 1}` with `retryLimit: 0`.
- `backfillPodStatus(db)` recomputes every order that has linked records, one transaction each (for the plan 08 seed).

## Verification

- Unit: `pnpm vitest run --project unit` 44 files, 541 tests pass (includes kernel-guard).
- Integration: `mutate-outbox`, `pod-status` (10 cases, including PICKUP leaves status, relink of two orders, Promise.all two-record case run in 3 rounds, rollback, payload content, backfill) and the full integration project were run; 227 of 228 pass (see below).
- `pnpm lint` and `pnpm typecheck` clean.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug prevention] Order lock moved before the CmrRecord update**
- **Found during:** Task 2 design
- **Issue:** The plan calls `recomputePodStatusTx` (which takes the Order lock) after `appendEventsTx`. The CmrRecord update takes a foreign-key FOR KEY SHARE lock on the Order row; two transactions then upgrading to FOR UPDATE can deadlock (tuple-lock queue).
- **Fix:** Added `lockOrdersTx` (same id-ordered FOR UPDATE) and call it before `appendEventsTx`; `recomputePodStatusTx` still locks again (a no-op for the holder) and runs after.
- **Files modified:** `lib/cmr/pod-recompute.ts`, `lib/cmr/service.ts`
- **Commit:** 2b4b4fe

## Deferred Issues

- `tests/integration/seed.test.ts` "is idempotent" failed once in the full parallel integration run (`first.captureLink.created` was false) and passes when run alone. It shares the test database with `demo-reset.test.ts`, which also creates the "Demo dock" link, so it is a cross-file race that predates this plan (seed code is untouched here). Not fixed; out of scope.

## Known Stubs

None.

## Threat Flags

None. The payload allow-list reduces surface; the enqueue helper writes no rows.

## Notes for later plans

- Callers that want to avoid starting pg-boss in tests pass `opts.notify` (a spy); otherwise the default enqueues to the `webhook` queue, which has no worker until the dispatcher plan.
- The default `notify` is not part of the kernel single-writer guard (it only sends jobs).

## Self-Check: PASSED

Files found: lib/cmr/pod.ts, lib/cmr/pod-recompute.ts, lib/webhooks/events.ts, lib/webhooks/enqueue.ts, the three test files. Commits found: 6ad9751, 2b4b4fe.
