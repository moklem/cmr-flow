---
phase: quick-261104-3as
plan: 01
status: complete
completed: 2026-11-04
commits:
  - d4ed069  # Task 1: server requires and records the attestation, pure loupe and gate logic
  - fe62885  # Task 2: whole-photo preview with loupe and one driver confirmation before Send
  - 070fbe2  # Task 3: Driver confirmed block and claim-vs-evidence line on the record page
  - 4b0e294  # Task 4: e2e, smoke script, docs and wording
requirements: [FR-B-06, FR-B-09, FR-B-16, FR-B-18, FR-B-19, FR-B-20, FR-O-06]
---

# Quick 261104-3as: Driver attestation step, whole-photo preview with loupe, no auto-approval wording

One required "readable and signed" checkbox before Send (D3 revised), a whole-photo preview with a bottom-right 3x loupe, the claim recorded in `CmrRecord.meta` and the hash-chained `captured` event (no migration), shown to the clerk, never treated as evidence; all live auto-approval wording removed.

## What changed

- Task 1: `lib/client/loupe-math.ts`, `lib/client/attestation.ts`, `lib/cmr/attestation.ts` (pure, unit-tested); the captures route requires the `attestation` field (400 `VALIDATION_ERROR`); `createCmr` stores `{qualityOk, signed, moment, at, actorName}`; integration tests incl. `attestation-claim.test.ts`.
- Task 2: `PhotoPreview`, `AttestationPanel`, `PagesStep`, `CaptureShell`, `UploadStatus`, `upload.ts`, `queue.ts` (legacy entries become REJECTED `ATTESTATION_MISSING` with Take photos again / Discard), EN/DE field messages.
- Task 3: `components/office/DriverAttestation.tsx`, record page selects `meta`, EN/DE office messages. Block "Driver confirmed" (readable, signed, name, time, moment), neutral line for paper records without one, mismatch warning when a DELIVERY_POD attested signed still has `POD_INCOMPLETE`.
- Task 4: e2e helpers (`tickAttestation`, `sendAndGetReceipt` checks preview, loupe, disabled Send and hint), new `tests/e2e/attestation.spec.ts` (5 tests), updates to capture-flow (touch-target check measures the checkbox label row), capture-offline, field-de, scan-pod-clean, scan-pod-unsigned; API posters and `scripts/smoke-deploy.ts` send the attestation; SPEC 24.5 plus FR-B-06/09/16/19, FR-O-06, section 17, section 21 KPI line; PROGRESS entry; CLAUDE.md, PROJECT, REQUIREMENTS, ROADMAP wording; comments in `lib/extraction/pipeline.ts` and `lib/validation/evaluate.ts` (comment only).

## Real numbers

| Gate | Result |
|---|---|
| `pnpm lint` | clean |
| `pnpm typecheck` | clean |
| `pnpm test` | 54 files, 547 tests passed (unit: 35 files, 389 tests; integration: 19 files, 158 tests) |
| `pnpm test:e2e` run 1 | 30 passed, 1 failed (my new pickup test used a locator `label.filter({has: <page-scoped locator>})` that cannot match), 0 skipped |
| `pnpm test:e2e` run 2 (final) | 31 passed, 0 failed, 0 skipped (Pixel 7 project, mock extraction) |
| `grep -n attestation lib/validation/evaluate.ts lib/cmr/decide.ts` | no output |
| `grep -rniE "auto-?approv" lib app components CLAUDE.md .planning/PROJECT.md .planning/REQUIREMENTS.md .planning/ROADMAP.md` | no output |

## Remaining auto-approval hits (all history)

- `docs/SPEC.md` lines 695, 701, 703, 706: 24.3 bullets marked "(Superseded by 24.4)".
- `docs/SPEC.md` lines 709 and 715: the 24.4 history paragraph and its "Removed" bullet.
- `docs/SPEC.md` line 728: the 24.5 sentence stating the "% auto-approved" KPI is gone.
- `docs/PROGRESS.md`: older dated entries (not edited) and the new entry's wording about what was removed.
- `tests/integration/decide-scenarios.test.ts:76` and `tests/unit/validation/evaluate.test.ts:253`: test titles stating "never auto-approved" / "no auto-approval threshold any more" (negative assertions; not in the grep gate).

## Deviations from plan

- [Rule 1 - Bug in my own test] The first e2e run had one failure in the new pickup test (wrong locator); fixed and re-run, see numbers above.
- `tests/e2e/capture-flow.spec.ts`: the existing 48 px touch-target scan included `input` and would flag the 28 px checkbox; it now excludes checkboxes and measures the label row that contains one (as the plan intended).
- The German hint reads "Zum Senden das Kästchen anhaken" (as written in Task 2's messages); the field-de spec asserts that text.
- Task 3 and 4 were run by a continuation executor; Tasks 1 and 2 by the previous one.

## Known stubs

None.

## Threat flags

None new. T-3as-01..05 mitigations are implemented as planned (strict schema and moment match, claim not fed into evaluate.ts, written once in the hash-chained event, legacy queue entries surfaced).

## Open questions

- Quality thresholds are still uncalibrated on real phone photos (Phase 4).
- Loupe (pointer events, `touch-action: none`) and the checkbox row not yet tried on a real iPhone Safari 16+ and an old Android.
- Drivers' phones may still hold queue entries from the previous app version; they will appear as "not sent" with Take photos again / Discard.
- `messages/*/office.json` still has `record.decidedBySystem` = "Approved automatically" (shown only for older records with `decidedBy` system); not part of the grep gate and left unchanged. Decide whether to relabel it.
- Hosted smoke check (`scripts/smoke-deploy.ts`, now sending the attestation) to be run by the orchestrator after deploy.

## Self-Check: PASSED

Commits d4ed069, fe62885, 070fbe2, 4b0e294 exist on main; `components/office/DriverAttestation.tsx` and `tests/e2e/attestation.spec.ts` exist. Not pushed, not deployed; `.planning/config.json`, STATE.md and this directory not committed.
