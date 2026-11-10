---
phase: 02-office-completeness-route-checker-and-external-api
plan: 06
subsystem: kernel
tags: [webhooks, outbox, events, cmr-captured, cmr-extracted, cmr-flagged]
requires:
  - phase: 02-03
    provides: enriched outbox payload (buildEventBase), deliveryIds, notifyDeliveries
provides:
  - writeOutboxTx, the single WebhookDelivery writer shared by createCmr and mutate()
  - cmr.captured from createCmr (same transaction as the genesis event), CreateCmrResult.deliveryIds
  - cmr.extracted on the first successful reading
  - cmr.flagged on re-evaluation that adds a warn or block code
  - integration proof of the full D-11 catalogue and payload privacy
affects: [02-09, 02-11, 02-12]
tech-stack:
  added: []
  patterns: ["one outbox helper, called inside the caller's transaction, merges the allow-listed base over caller extras"]
key-files:
  created:
    - tests/integration/webhook-events.test.ts
  modified:
    - lib/cmr/service.ts
    - lib/cmr/decide.ts
    - lib/extraction/pipeline.ts
key-decisions:
  - "createCmr takes opts.notify like mutate() and calls it (or notifyDeliveries) after commit without awaiting"
  - "cmr.flagged is computed in decideInTx from projection.flagCodes against record.flagCodes; the first reading, a reopen and a record whose pipeline is not DONE never emit it"
requirements-completed: [FR-API-03, FR-X-02]
duration: 25min
completed: 2026-11-10
---

# Phase 2 Plan 06: Complete webhook event catalogue Summary

All six D-11 events (captured, extracted, needs_review, flagged, approved, rejected) now fire with the enriched payload (`podStatus`, `dsvOrderId`, `origin`, `captureMoment`, `podComplete` and the rest of the 13-key base); `cmr.issued` and `cmr.delivered` stay reserved and never produce a row.

## Tasks

| Task | Name | Commit |
|------|------|--------|
| 1 | Emit cmr.captured, cmr.extracted and cmr.flagged through the kernel | 897155b |
| 2 | Integration test of the event catalogue and payload privacy | dca2fc2 |

## What was done

- `lib/cmr/service.ts`: the outbox loop moved into the module-level `writeOutboxTx(tx, items, state)`; `mutate()` and `createCmr()` both call it, so `webhookDelivery.create` occurs once in the file (the kernel guard test stays green). `createCmr` writes one `cmr.captured` item (`data: {pageCount}`) after the genesis event, with the just-created state (PROCESSING, CAPTURED, no order, headSeq and headHash from the append). `CreateCmrResult` gained `deliveryIds` (empty for replays) and an optional `notify`.
- `lib/extraction/pipeline.ts`: the successful extraction plan returns `[cmr.extracted {parseStatus, flags}, ...decision.webhooks]`. `failExtraction` is unchanged (needs_review only, D-22).
- `lib/cmr/decide.ts`: after the reopen logic, `cmr.flagged` is added when `input.reason !== 'extracted'`, no reopen, `record.pipelineState === 'DONE'` and at least one new code with severity warn or block; data has `flags` and `newFlags: [{code, severity}]`.
- `tests/integration/webhook-events.test.ts` (11 tests): capture (two pages, replay gives no second row and no notify, inactive subscription gets nothing), first reading (captured, extracted, needs_review, order of extracted before needs_review, no flagged), failed extraction (captured and needs_review only), edit adding POD_INCOMPLETE (flagged with newFlags; restoring box 24 adds nothing), reopen (needs_review, no flagged, also when the edit adds a blocking flag), order link, approve of a delivery proof (podStatus APPROVED, dsvOrderId) and of a pickup (podStatus unchanged NONE), reject, privacy sweep (envelope, base keys, forbidden keys, driver name, statusToken, captureLinkToken, device id not in any body text) and no rows for the reserved events.

## Verification

- `pnpm vitest run --project integration` for create-cmr, extract-pipeline, decide-scenarios, mutate-outbox: 47 passed; kernel-guard unit test: 3 passed; webhook-events: 11 passed (run twice).
- `pnpm lint` and `pnpm typecheck` clean.
- Full integration project: 27 files, 246 tests passed (the seed idempotency flake did not occur). `pnpm test:unit`: 50 files, 612 tests passed.

## Deviations from Plan

None. Existing tests needed no change (none assert the exact event list).

## Known Stubs

None.

## Threat Flags

None. T-02-23 (payload privacy) is mitigated by the base allow-list plus fixed extras and proven by the privacy test; T-02-24 by the single `writeOutboxTx` writer; T-02-25 by writing outbox rows in the same transaction as the audit event.

## Notes

- The order-link test asserts flagged only when the link adds `DATA_MISMATCH` (data dependent), so it checks consistency rather than a fixed count.
- `cmr.flagged` is a decision-step event: it fires for office edits and order links on a finished record, not for field or system projection-only writes.

## Self-Check: PASSED

Files found: lib/cmr/service.ts, lib/cmr/decide.ts, lib/extraction/pipeline.ts, tests/integration/webhook-events.test.ts. Commits found: 897155b, dca2fc2.
