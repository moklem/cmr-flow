---
phase: 01-kernel-and-module-b-walking-skeleton-deployed
plan: 11
subsystem: field-ui
tags: [confirm, status-polling, pod-hint, verify-qr, status-page, next-intl, playwright, kernel]

requires:
  - phase: 01-04
    provides: mutate() kernel, eventKey idempotency
  - phase: 01-06
    provides: CaptureShell, IndexedDB queue, ZoomViewer, field namespace
  - phase: 01-07
    provides: status endpoint, mock scenarios
  - phase: 01-08
    provides: decideInTx, evaluate (box-24 evidence rules)
  - phase: 01-09
    provides: office reject (reason shown to the driver)
  - phase: 01-10
    provides: fields namespace and field-label helper
provides:
  - confirmCapture + POST /api/internal/captures/{statusToken}/confirm (version user_confirmed, hashed box-24 assertions)
  - loadCaptureStatus (single builder of the status document)
  - Phone screens F5 processing, F6 confirm, F7 blocking POD hint, F8 done with verify QR
  - Driver status page /status/{token} (F9) with rejection reason and Scan again
  - SPEC section 20 scenarios 1 and 2 plus the rejection re-scan as e2e specs
affects: [01-12]

tech-stack:
  added: []
  patterns:
    - "The post-upload screen is derived from the status document, never from local guesses, so a reload lands on the right screen"
    - "Driver statements are stored as hashed version data (assertions) and re-evaluated by the same decision step"
    - "QR rendered as an SVG data URL in an <img>, no dangerouslySetInnerHTML"

key-files:
  created:
    - lib/cmr/confirm.ts
    - lib/cmr/confirm-fields.ts
    - lib/cmr/capture-status.ts
    - app/api/internal/captures/[statusToken]/confirm/route.ts
    - lib/client/status-poll.ts
    - lib/client/confirm-draft.ts
    - lib/client/edit-input.ts
    - components/field/PostSendFlow.tsx
    - components/field/ProcessingStep.tsx
    - components/field/ConfirmStep.tsx
    - components/field/ConfirmFieldRow.tsx
    - components/field/PodHint.tsx
    - components/field/DoneStep.tsx
    - components/field/VerifyQr.tsx
    - components/field/StatusCard.tsx
    - app/(field)/status/[token]/page.tsx
    - app/(field)/status/[token]/StatusShell.tsx
    - messages/en/status.json
    - messages/de/status.json
    - tests/integration/confirm.test.ts
    - tests/unit/client/status-poll.test.ts
    - tests/unit/client/edit-input.test.ts
    - tests/e2e/scan-pod-approved.spec.ts
    - tests/e2e/scan-pod-unsigned.spec.ts
    - tests/e2e/status-rejected.spec.ts
    - tests/e2e/field-de.spec.ts
    - tests/e2e/helpers/office-actions.ts
  modified:
    - app/(field)/s/[token]/CaptureShell.tsx
    - app/api/internal/captures/[statusToken]/route.ts
    - components/field/UploadStatus.tsx
    - lib/client/device.ts
    - lib/client/queue.ts
    - lib/cmr/fields.ts
    - lib/validation/evaluate.ts
    - messages/en/field.json
    - messages/de/field.json
    - tests/unit/validation/evaluate.test.ts
    - tests/e2e/helpers.ts
    - tests/e2e/skeleton.spec.ts
    - tests/e2e/capture-flow.spec.ts
    - tests/e2e/capture-offline.spec.ts
    - tests/e2e/office-review.spec.ts
    - docs/SPEC.md
    - docs/PROGRESS.md

key-decisions:
  - "The box-24 acknowledgement is stored as data (assertions) and is not evidence: It is there -> POD_SIGNATURE_DISPUTED, Not signed -> POD_INCOMPLETE, a ticked box alone changes no flag"
  - "Not signed in the POD hint sends the confirmation immediately (matches the e2e path Not signed -> Done); It is there returns to the confirm screen with the box ticked"
  - "Tapping Confirm counts as the person's review of the key fields shown (userConfirmedPaths), which lifts LOW_CONFIDENCE without rewriting confidences"
  - "The status page polls every 5 s until the office decided; the capture-side poll is 2 s until DONE/FAILED"
  - "Rejecting from the e2e goes through the real office API (login + reject) instead of importing rejectRecord, to keep the Playwright process free of the server's DB and pg-boss singletons"

patterns-established:
  - "Shared key-field map KEY_PROP_BY_PATH and BOX24_KEY_PATHS in lib/cmr/fields.ts (evaluate and the confirm screen use the same list)"
  - "e2e helpers: confirmDelivery(page) returns the receipt; recordByPublicId reads the projection row"

requirements-completed: [FR-B-16, FR-B-17, FR-B-18, FR-B-19, FR-X-06]

duration: ~110 min
completed: 2026-11-03
---

# Phase 1 Plan 11: Confirm, POD hint, done screen and driver status page Summary

**The phone now polls its record, shows a key-field confirm screen with a box-24 acknowledgement (or a blocking POD hint), writes an audited `user_confirmed` version that is re-evaluated by the same decision step, and ends on a done screen with the receipt and a QR of the read-only verify URL; the driver status page shows the office's rejection reason and a Scan again path.**

## Accomplishments

- **Confirm endpoint (Task 1).** `confirmCapture` resolves the record by statusToken and requires pipelineState DONE. Edits are limited to the eleven key fields; an edited leaf becomes `source: user`, confidence 1.0, every other leaf keeps its stored value, confidence and source. `data.assertions { podAssertion, box24Acknowledged }` is written into the version and therefore hashed. `decideInTx` re-evaluates, the `confirmed` event carries the edited paths, the reviewed paths and the assertions. Once per record through `eventKey 'confirmed:<cmrId>'` (409 ALREADY_CONFIRMED, also under two concurrent calls). Errors: 404, 409 NOT_READY, 409 NOT_CONFIRMABLE (rejected), 422 BOX24_ACK_REQUIRED, 422 INVALID_EDIT, 422 INVALID_ASSERTION.
- **Processing (F5).** Three-line step list from `pipelineState` (Photos received / Reading the document / Checking against the order), `aria-live`, after 90 s the background message with the receipt number and a Check status link; FAILED and NOT_A_CMR have their own copy with Scan again.
- **Confirm (F6).** Page image from `pages[i].url` (the view-token file route), tap opens ZoomViewer, page selector for several pages, no crop. Order chip, key-field rows (56 px, amber below 0.85 with Edit, inline Save change / Discard edit, empty value shows Not found), box-24 acknowledgement row (48+ px hit area) and "The receiver did not sign". Confirm and send is disabled with the helper text until the box is ticked. Edits and ticks are kept in localStorage per status token.
- **POD hint (F7).** Replaces the confirm view when a delivery has neither signature nor stamp, or on "The receiver did not sign". Exactly three choices; no confirm button behind it.
- **Done (F8).** Receipt at 32 px mono (`select-all`), QR (error correction M, 4-module quiet zone, 224 px) of `/v/{viewToken}` only, Copy number, Check status, Scan next CMR. Header hidden.
- **Status page (F9).** `/status/{token}` thin client shell (no Prisma import): In review / Approved / Rejected, receipt, capture time, page count, reason, Scan again to `/s/{captureToken}?moment=...`. Invalid token message.
- **Specs.** SPEC section 20 scenario 1 (clean POD, APPROVED by the system with an `approved` event under the system actor) and scenario 2 (unsigned box 24: POD hint, Not signed, NEEDS_REVIEW with POD_INCOMPLETE; plus the It is there path giving POD_SIGNATURE_DISPUTED), rejection re-scan, and a German pass over the whole flow.

## Task Commits

1. Task 1: `51dff0c` (feat) - confirm kernel function, route, shared status builder, `not_signed` rule in evaluate, 17 integration tests
2. Task 2 (and the UI of Task 3): `0a11681` (feat) - polling, processing, confirm, POD hint, done screen with QR, shell wiring, EN/DE copy, unit tests
3. Task 3: `03842c2` (feat) - status page, updated and new e2e specs
4. Docs: `b5bd287` (docs) - SPEC 24.3 and PROGRESS notes

Note: DoneStep, VerifyQr and StatusCard are in commit `0a11681` rather than in the Task 3 commit because `PostSendFlow` imports them and the build must compile at every commit. Tests and implementation were committed together per task, as in earlier plans (no separate RED commits).

## Verification

- `pnpm lint`, `pnpm typecheck`: clean.
- `pnpm test` (unit + integration): 47 files, 477 tests pass (432 before; +17 confirm integration, +2 evaluate, +18 edit-input, +7 status-poll, +1 message parity file for status.json).
- `pnpm build`: succeeds; new routes `/api/internal/captures/[statusToken]/confirm` and `/status/[token]` listed.
- `pnpm test:e2e`: 26 of 26 specs pass on the Pixel 7 profile (20 before; +scan-pod-approved, +2 scan-pod-unsigned, +2 status-rejected, +field-de). That includes skeleton, capture-flow, capture-offline, tamper, office-review and office-edit-verify. Touch targets (buttons, links, the checkbox row) were asserted at 48 px on the confirm and done screens.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing critical] `Not signed` was ignored when the model had detected a signature**
- **Found during:** Task 1 design (T-01-58)
- **Issue:** `evaluate()` only looked at `podAssertion` when there was no document evidence, so a driver saying "not signed" on a record with a detected signature produced no flag and the record could stay auto-approved.
- **Fix:** `podAssertion === 'not_signed'` now always yields POD_INCOMPLETE (own message), so the record goes to review. Unit and integration tests added.
- **Files:** lib/validation/evaluate.ts, tests/unit/validation/evaluate.test.ts, tests/integration/confirm.test.ts
- **Commit:** 51dff0c

**2. [Rule 3 - Blocking] Pollution of the shared e2e database**
- **Found during:** Task 3 planning
- **Issue:** `office-review` leaves an APPROVED record for the clean-POD scenario; the plan wants `scan-pod-approved` to upload the same order and moment through the UI, which would then be DUPLICATE_SUSPECTED and not approvable.
- **Fix:** `office-review` rejects its clean record at the end of that test through the office API. No weakening of what it tests.
- **Commit:** 03842c2

### Plan adjustments (not bugs)

- `rejectRecord` is called through the real office API (login + reject) in `status-rejected`, not imported into the Playwright process (it would start pg-boss and the DB singleton there).
- The QR's content is not decoded from the picture (no QR decoder dependency was added). The e2e instead checks that the `src` SVG equals `QRCode.toString(data-encoded-url, M, margin 4)` byte for byte, and that the encoded URL contains `/v/` and not the status token.
- Extra files beyond the list: `lib/cmr/capture-status.ts`, `lib/cmr/confirm-fields.ts`, `lib/client/confirm-draft.ts`, `lib/client/edit-input.ts`, `components/field/PostSendFlow.tsx`, `components/field/StatusCard.tsx`, `tests/e2e/field-de.spec.ts`, `tests/e2e/helpers/office-actions.ts`; `KEY_PROP_BY_PATH` and `BOX24_KEY_PATHS` moved into `lib/cmr/fields.ts` so `evaluate` and the screen share them. The old "Check this record" string was dropped from `field.json` (the QR link replaces it).
- `Not signed` sends the confirmation at once (the plan's e2e path ends on Done right after it); `Retake photo` starts a new capture and leaves the first record in the office queue.
- Edit exists only on amber rows or already-edited rows (UI-SPEC), not on every row.

## Known Limitations / NOT verified

- **DE copy is machine-assisted and not reviewed by a native speaker.** NL and PL fall back to EN.
- **Nothing ran on a real device or in WebKit/iOS Safari**, only Chromium with the Pixel 7 profile against `next build && next start`. The native camera input, iOS storage behaviour and old Android WebViews are untested.
- **No service worker yet.** Confirming needs a connection: a failed confirm shows "Could not send..." and keeps the draft, but a phone that is offline cannot reopen the page.
- Retake photo leaves the unconfirmed first record in the review queue, and the new capture of the same order and moment is likely to be flagged DUPLICATE_SUSPECTED. Not handled.
- "Possible order {ref}: tap to check" shows the printed reference (the status document carries no order data on purpose, T-01-60) and has no tap action; without a printed reference it says "Possible order found. The office will check it."
- The 0.85 amber threshold is a client default (`CONFIRM_THRESHOLD_DEFAULT`); a different `CONFIRM_THRESHOLD` on the server does not change the colouring on the phone.
- A wrong value that the model was sure about (green row) cannot be edited on the phone, only by the office.
- Confirmation edits are not shown back to the driver after sending; the driver sees Done in every case.
- Quality prompts did not appear for the generated `pod-clean-100002` / `pod-unsigned-100004` fixtures in the e2e run; the blur thresholds remain uncalibrated against real photos (01-06).

## Known Stubs

None. The `Check status` link, Copy number and Scan next CMR are wired.

## Threat Model Status

- T-01-57 (confirm by someone else): statusToken only, once per record (tested incl. concurrent calls), actor name and device id recorded.
- T-01-58 (driver forces approval): edits limited to key fields; re-evaluation through `decideInTx`; It is there -> POD_SIGNATURE_DISPUTED, Not signed -> POD_INCOMPLETE, never auto-approved; a user-typed box-24 value is a claim (all tested).
- T-01-59 (QR leaks status capability): QR encodes the VIEW url only (e2e).
- T-01-60 (status page shows order data): receipt, time, pages, status, reason only (e2e asserts no order reference text).
- T-01-61 (XSS): QR as data-URL `<img>`, reject reason through React text; no `dangerouslySetInnerHTML`.
- T-01-62 (polling load): 2 s / 5 s intervals, stops on terminal states and on abort (unit-tested).

## Self-Check: PASSED

- Files exist: lib/cmr/{confirm,confirm-fields,capture-status}.ts, app/api/internal/captures/[statusToken]/confirm/route.ts, components/field/{PostSendFlow,ProcessingStep,ConfirmStep,ConfirmFieldRow,PodHint,DoneStep,VerifyQr,StatusCard}.tsx, app/(field)/status/[token]/{page,StatusShell}.tsx, messages/{en,de}/status.json, the new test files.
- Commits 51dff0c, 0a11681, 03842c2, b5bd287 exist in `git log`.
