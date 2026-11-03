---
phase: quick-261103-r7w
plan: 01
status: complete
subsystem: field-flow, approval, validation, docs
tags: [phone-flow, quality-gate, approval, e2e]
requirements: [FR-B-06, FR-B-16, FR-B-17, FR-B-18, FR-B-19, FR-B-20]
commits:
  - 8ec0687  # Task 1 (previous executor): strict two-step quality gate, immediate receipt after Send
  - dd67544  # Task 2 (previous executor): always human approval, POD_INCOMPLETE from the document, confirm API retired
  - 23d105b  # Task 3: e2e suite and smoke script
  - cfaa069  # Task 4: SPEC FR-B-06/16..20 + 24.4, PROGRESS, ROADMAP, REQUIREMENTS wording
completed: 2026-11-03
---

# Quick 261103-r7w: Phone flow without extraction wait, always human approval

Photo, strict two-step quality gate, Send, then the receipt, verify QR and Check status link at once; the extraction runs in the background and only the office sees it. No auto-approval anywhere: every finished extraction is NEEDS_REVIEW and only an `office_user` can approve (kernel guard in `mutate()`).

## Tasks

| Task | What | Commit |
|---|---|---|
| 1 | Pure `gateReducer`, two-step QualitySheet (Retake primary, Escape retakes, Send anyway then Yes keep this photo), page warning, DoneStep straight from a SENT queue entry, processing/confirm/POD-hint screens deleted | 8ec0687 |
| 2 | `evaluate` returns flags only, `decideInTx` never approves, POD_INCOMPLETE from document evidence, confirm route/lib and awaiting marker deleted, phone status document trimmed, AUTO_APPROVE settings removed, kernel approval guard + test | dd67544 |
| 3 | E2E rewritten for the new flow (`sendAndGetReceipt`, `waitForRecord`), `scan-pod-approved` renamed `scan-pod-clean`, `scan-pod-unsigned`, gate test, one-send-one-record test; `smoke-deploy.ts` without confirm step; DEPLOY.md | 23d105b |
| 4 | SPEC 9.2 FR-B-06, 9.5, 9.6, 16, 17, 21, 22, FR-A-06 wording, new 24.4 (24.3 bullets marked superseded), PROGRESS entry, ROADMAP Phase 1 criteria, REQUIREMENTS wording (IDs unchanged) | cfaa069 |

## Removed

- Auto-approval path; env `AUTO_APPROVE` and `AUTO_APPROVE_THRESHOLD` (lib/env.ts, .env.example, render.yaml; old values on a machine or on Render are ignored by zod); `holdApproval`.
- Phone screens `ProcessingStep`, `ConfirmStep`, `ConfirmFieldRow`, `PodHint`, `PostSendFlow`; `lib/client/confirm-draft.ts`, `edit-input.ts`.
- `POST /api/internal/captures/{statusToken}/confirm`, `lib/cmr/confirm.ts`, `confirm-fields.ts`.
- Awaiting-phone marker (`lib/cmr/awaiting.ts`, inbox chip, record header chip).
- `keyFields`, `flags`, `match`, `confirmed` in the phone status document (now only receipt, capture time, pages, decision).
- Obsolete tests: confirm.test, phone-flow-single-record integration test, awaiting.test, edit-input.test, the POD_SIGNATURE_DISPUTED e2e test and the high-confidence-Edit e2e test.

## Kept dormant, and why

- `data.assertions` in the version schema (lib/cmr/schema.ts) and VersionReason `user_confirmed` with its office label: older versions in the live DB contain them and are hashed; removing them would change how those versions parse.
- `POD_SIGNATURE_DISPUTED` flag code, severity and messages: no longer raised, but stored flags of older records must still render and filter.
- `system_approval_reverted` path in `decideInTx`: reverts legacy records approved by the system before 2026-11-03 on their next re-evaluation (hash-chained `flag_added` event).
- `CONFIRM_THRESHOLD`: stays, it drives `LOW_CONFIDENCE` and the amber fields in the office.

The remaining grep hits for `AUTO_APPROVE|podAssertion` in code are exactly these: the dormant `assertions` schema, its schema test, and the env test asserting the retired keys are ignored.

## Verification (real numbers, final state, local)

- `pnpm lint`: clean. `pnpm typecheck`: clean (covers `scripts/smoke-deploy.ts`).
- `pnpm test`: 50 files, 496 tests passed (unit: 32 files, 348 tests; integration against Docker Postgres: 18 files, 148 tests).
- `pnpm test:e2e` (Pixel 7, mock extraction, port 3100, DB cmr_e2e): 26 passed, 0 failed, 0 skipped, 2.6 min; passed on the first run, no flake reruns needed.
- Not run: `scripts/smoke-deploy.ts` (orchestrator runs it after deploying), a real phone, WebKit.

## Deviations from Plan

None of substance. Small additions: `waitForRecord` and `createRecordInReview` now wait for `pipelineState = DONE` as well as NEEDS_REVIEW (a record is NEEDS_REVIEW before the extraction finishes, so polling the status alone would be racy). `scan-pod-clean` inserts a temporary `WebhookSubscription` row directly in the e2e DB (the seed has none) to prove exactly one `cmr.approved` delivery follows the clerk decision, and removes it in `finally`. The office-review spec no longer approves its clean record (it rejects it for cleanup) so only `scan-pod-clean` leaves an approved pod-clean-100002 record (otherwise a later upload would be a DUPLICATE_SUSPECTED).

## Open questions

1. CLAUDE.md still says "auto-approval" in the project description (not edited, per instruction).
2. FR-O-06 KPI "% auto-approved" needs a replacement metric in Phase 3 (the requirement text itself is unchanged).
3. Quality thresholds in `lib/client/quality-thresholds.ts` remain uncalibrated on real phone photos (Phase 4); a strict gate with uncalibrated thresholds may block good photos or let bad ones through, test on a real phone.
4. The live Render service may still carry `AUTO_APPROVE` variables; they are ignored, but can be deleted from the dashboard (render.yaml no longer lists them).
5. After deploy, run `scripts/smoke-deploy.ts` against the live URL; it now expects reviewStatus NEEDS_REVIEW.

## Self-Check: PASSED

Commits 8ec0687, dd67544, 23d105b, cfaa069 exist; scan-pod-clean.spec.ts, scan-pod-unsigned.spec.ts, phone-flow-single-record.spec.ts, SPEC 24.4 present; .planning/config.json and .planning/quick artifacts not committed.
